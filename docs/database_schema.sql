-- ============================================================================
-- BLITZ AI — LƯỢC ĐỒ CƠ SỞ DỮ LIỆU ĐẦY ĐỦ (PostgreSQL / Supabase + pgvector)
-- Bao gồm:
--   1. Quản lý Đơn vị (Multi-tenant) & Hồ sơ người dùng (RBAC: manager | analyst)
--   2. 5 Bảng nghiệp vụ quan hệ (customers, products, orders, order_items, inventory)
--   3. Tài khoản chỉ đọc `bi_readonly` + Thu hồi quyền cột PII + RLS cô lập Tenant
--   4. Kho tài liệu & Vector Chunks (`pgvector` 1536 chiều + RPC `match_document_chunks`)
--   5. Phiên hội thoại, Lịch sử tin nhắn, Nhật ký kiểm toán AI & Truy vấn đã lưu
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "vector";

-- ============================================================================
-- 1. ĐƠN VỊ (TENANTS) & HỒ SƠ NGƯỜI DÙNG (PROFILES)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.tenants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    slug text UNIQUE NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.profiles (
    id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    email text NOT NULL,
    full_name text,
    role text NOT NULL CHECK (role IN ('manager', 'analyst')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_tenant ON public.profiles(tenant_id, role);

-- Khởi tạo sẵn 2 đơn vị mô phỏng (idempotent)
INSERT INTO public.tenants (name, slug)
VALUES
    ('Nova Retail Vietnam', 'nova-retail'),
    ('Apex FMCG Distribution', 'apex-fmcg')
ON CONFLICT (slug) DO NOTHING;

-- ============================================================================
-- 2. 5 BẢNG NGHIỆP VỤ QUAN HỆ
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.customers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    customer_code text NOT NULL,
    full_name text NOT NULL,
    segment text,
    region text,
    city text,
    phone text,
    email text,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, customer_code)
);

CREATE TABLE IF NOT EXISTS public.products (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    sku text NOT NULL,
    product_name text NOT NULL,
    category text NOT NULL,
    brand text,
    list_price numeric(14, 2) NOT NULL CHECK (list_price >= 0),
    unit_cost numeric(14, 2) NOT NULL CHECK (unit_cost >= 0),
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, sku)
);

CREATE TABLE IF NOT EXISTS public.orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    order_code text NOT NULL,
    customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    order_date date NOT NULL,
    channel text,
    status text NOT NULL CHECK (status IN ('completed', 'cancelled', 'returned', 'processing')),
    shipping_fee numeric(14, 2) NOT NULL DEFAULT 0,
    cancel_reason text,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, order_code)
);

CREATE TABLE IF NOT EXISTS public.order_items (
    id bigserial PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    quantity integer NOT NULL CHECK (quantity > 0),
    unit_price numeric(14, 2) NOT NULL CHECK (unit_price >= 0),
    discount_amount numeric(14, 2),
    returned_qty integer NOT NULL DEFAULT 0 CHECK (returned_qty >= 0 AND returned_qty <= quantity)
);

CREATE TABLE IF NOT EXISTS public.inventory (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    warehouse text NOT NULL,
    stock_on_hand integer NOT NULL DEFAULT 0 CHECK (stock_on_hand >= 0),
    reserved_qty integer NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
    reorder_point integer NOT NULL DEFAULT 10 CHECK (reorder_point >= 0),
    last_restocked_at date,
    UNIQUE (tenant_id, product_id, warehouse)
);

CREATE INDEX IF NOT EXISTS idx_orders_tenant_date_status ON public.orders(tenant_id, order_date, status);
CREATE INDEX IF NOT EXISTS idx_order_items_tenant_order ON public.order_items(tenant_id, order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_tenant_product ON public.order_items(tenant_id, product_id);
CREATE INDEX IF NOT EXISTS idx_products_tenant_category ON public.products(tenant_id, category);
CREATE INDEX IF NOT EXISTS idx_inventory_tenant_wh ON public.inventory(tenant_id, warehouse);

-- ============================================================================
-- 3. TÀI KHOẢN CHỈ ĐỌC `bi_readonly` + THU HỒI QUYỀN CỘT PII + RLS MULTI-TENANT
-- ============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bi_readonly') THEN
        CREATE ROLE bi_readonly LOGIN PASSWORD 'CHANGE_ME_STRONG_PASSWORD';
    END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO bi_readonly;

-- Chỉ cấp quyền đọc trên đúng các cột không chứa PII cho bảng customers
REVOKE ALL ON public.customers FROM bi_readonly;
GRANT SELECT (id, tenant_id, customer_code, full_name, segment, region, city, created_at)
    ON public.customers TO bi_readonly;

GRANT SELECT ON public.products, public.orders, public.order_items, public.inventory TO bi_readonly;

-- Bật Row-Level Security trên cả 5 bảng nghiệp vụ và ép lọc theo session variable `app.current_tenant_id`
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bi_readonly_tenant_customers ON public.customers;
CREATE POLICY bi_readonly_tenant_customers ON public.customers
    FOR SELECT TO bi_readonly
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS bi_readonly_tenant_products ON public.products;
CREATE POLICY bi_readonly_tenant_products ON public.products
    FOR SELECT TO bi_readonly
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS bi_readonly_tenant_orders ON public.orders;
CREATE POLICY bi_readonly_tenant_orders ON public.orders
    FOR SELECT TO bi_readonly
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS bi_readonly_tenant_order_items ON public.order_items;
CREATE POLICY bi_readonly_tenant_order_items ON public.order_items
    FOR SELECT TO bi_readonly
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS bi_readonly_tenant_inventory ON public.inventory;
CREATE POLICY bi_readonly_tenant_inventory ON public.inventory
    FOR SELECT TO bi_readonly
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

-- ============================================================================
-- 4. KHO TÀI LIỆU & VECTOR CHUNKS (RAG NGỮ CẢNH KPI / CHÍNH SÁCH)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    uploaded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    file_name text NOT NULL,
    storage_path text NOT NULL,
    file_size bigint NOT NULL DEFAULT 0,
    access_level text NOT NULL DEFAULT 'all' CHECK (access_level IN ('all', 'manager_only')),
    status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'ready', 'failed')),
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.document_chunks (
    id bigserial PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
    chunk_index integer NOT NULL,
    content text NOT NULL,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    embedding vector(1536) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_doc_chunks_tenant_doc ON public.document_chunks(tenant_id, document_id);

CREATE OR REPLACE FUNCTION public.match_document_chunks(
    query_embedding vector(1536),
    filter_tenant_id uuid,
    filter_role text DEFAULT 'analyst',
    match_threshold float DEFAULT 0.20,
    match_count int DEFAULT 10
)
RETURNS TABLE (
    id bigint,
    document_id uuid,
    file_name text,
    content text,
    metadata jsonb,
    similarity float
)
LANGUAGE sql
STABLE
AS $$
    SELECT
        dc.id,
        dc.document_id,
        d.file_name,
        dc.content,
        dc.metadata,
        1 - (dc.embedding <=> query_embedding) AS similarity
    FROM public.document_chunks dc
    JOIN public.documents d ON d.id = dc.document_id
    WHERE dc.tenant_id = filter_tenant_id
      AND d.tenant_id = filter_tenant_id
      AND d.status = 'ready'
      AND (filter_role = 'manager' OR d.access_level = 'all')
      AND 1 - (dc.embedding <=> query_embedding) >= match_threshold
    ORDER BY dc.embedding <=> query_embedding ASC
    LIMIT match_count;
$$;

-- ============================================================================
-- 5. HỘI THOẠI, NHẬT KÝ KIỂM TOÁN AI & TRUY VẤN ĐÃ LƯU
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.chat_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    title text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.chat_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL REFERENCES public.chat_sessions(id) ON DELETE CASCADE,
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('user', 'assistant')),
    content text NOT NULL,
    citations jsonb NOT NULL DEFAULT '[]'::jsonb,
    chart_config jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.query_audit_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    user_role text NOT NULL,
    question text NOT NULL,
    plan_json jsonb,
    generated_sql text,
    validation_passed boolean NOT NULL DEFAULT false,
    rejection_reason text,
    row_count integer,
    latency_ms integer,
    tokens_used integer,
    status text NOT NULL CHECK (status IN ('success', 'clarify', 'rejected', 'error')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_tenant_created ON public.query_audit_logs(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.saved_queries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    title text NOT NULL,
    question text NOT NULL,
    sql_query text,
    filters_applied jsonb NOT NULL DEFAULT '[]'::jsonb,
    chart_config jsonb,
    columns jsonb NOT NULL DEFAULT '[]'::jsonb,
    rows_preview jsonb NOT NULL DEFAULT '[]'::jsonb,
    row_count integer,
    tags jsonb NOT NULL DEFAULT '[]'::jsonb,
    is_pinned boolean NOT NULL DEFAULT false,
    last_run_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saved_queries_tenant_user
    ON public.saved_queries (tenant_id, user_id, is_pinned DESC, updated_at DESC);
