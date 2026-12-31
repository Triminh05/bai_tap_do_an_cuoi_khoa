# Từ điển Dữ liệu & Công thức KPI — Trợ lý Phân tích Kinh doanh (Đề 02)

Tài liệu này quy định thống nhất thông tin dữ liệu, lược đồ cơ sở dữ liệu quan hệ 5 bảng, phân quyền truy cập cột/chỉ tiêu theo đơn vị (Multi-tenant) & vai trò (RBAC), và công thức tính 10 chỉ tiêu KPI chuẩn. Tài liệu này có thể nạp vào kho RAG làm ngữ cảnh giải thích chỉ tiêu cho Trợ lý AI.

---

## 1. Phạm vi Dữ liệu, Quy mô & Phân quyền

### 1.1. Phiên bản & Quy mô dữ liệu (`v1.0-seed42`)
- **Đơn vị (Multi-tenant):** 2 đơn vị độc lập (`Nova Retail Vietnam` và `Apex FMCG Distribution`), cô lập dữ liệu bằng `tenant_id` trên mọi bảng kết hợp PostgreSQL RLS (`app.current_tenant_id`) cho tài khoản chỉ đọc `bi_readonly`.
- **Phạm vi thời gian chuẩn:** 12 tháng liên tục (`2025-12-01` đến `2026-11-30`).
- **Thống kê quy mô thực tế (`backend/scripts/seed_business_data.py`, `RANDOM_SEED = 42`):**

| Bảng / Chỉ số dữ liệu | Nova Retail Vietnam | Apex FMCG Distribution | Tổng cộng |
|---|---:|---:|---:|
| `customers` (Khách hàng) | 200 | 200 | 400 |
| `products` (Sản phẩm) | 40 | 40 | 80 |
| `inventory` (Tồn kho 3 kho) | 120 | 120 | 240 |
| `orders` (Đơn hàng) | 2.400 | 2.400 | 4.800 |
| — Đơn huỷ (`cancelled`) | 236 | 260 | 496 |
| — Đơn hoàn trả (`returned`) | 156 | 176 | 332 |
| `order_items` (Chi tiết giao dịch) | 6.056 | 5.949 | **12.005** |
| — Dòng `discount_amount IS NULL` | 300 | 251 | 551 |

### 1.2. Phân quyền truy cập dữ liệu & chỉ tiêu (RBAC)
- **Cột PII bị cấm tuyệt đối (mọi vai trò):** `customers.phone`, `customers.email` (thu hồi quyền `SELECT` ở tầng PostgreSQL `bi_readonly` và bị chặn ở tầng SQL AST parser).
- **Vai trò `manager`:** Được xem toàn bộ 10 chỉ tiêu KPI, bao gồm giá vốn (`products.unit_cost`), Lợi nhuận gộp và Biên lợi nhuận gộp.
- **Vai trò `analyst`:** Được xem doanh thu, đơn hàng, tỷ lệ huỷ/hoàn, sản phẩm, khách hàng (ẩn PII) và tồn kho; **không được truy vấn `products.unit_cost`**, Lợi nhuận gộp và Biên lợi nhuận gộp.

---

## 2. Từ điển Dữ liệu (5 Bảng Quan hệ)

### 2.1. `customers` (Khách hàng)
| Cột | Kiểu dữ liệu | Mô tả & Quy tắc |
|---|---|---|
| `id` | `uuid` (PK) | Mã định danh khách hàng |
| `tenant_id` | `uuid` (FK) | Đơn vị sở hữu |
| `customer_code` | `text` | Mã khách hàng duy nhất trong đơn vị |
| `full_name` | `text` | Tên khách hàng / đối tác |
| `segment` | `text` | Phân khúc (`Retail`, `Wholesale`, `VIP`, có thể `NULL`) |
| `region` | `text` | Khu vực (`North`, `Central`, `South`, có thể `NULL`) |
| `city` | `text` | Thành phố |
| `phone` | `text` | **CỘT CẤM (PII)** |
| `email` | `text` | **CỘT CẤM (PII)** |

### 2.2. `products` (Sản phẩm)
| Cột | Kiểu dữ liệu | Mô tả & Quy tắc |
|---|---|---|
| `id` | `uuid` (PK) | Mã định danh sản phẩm |
| `tenant_id` | `uuid` (FK) | Đơn vị sở hữu |
| `sku` | `text` | Mã SKU duy nhất trong đơn vị |
| `product_name` | `text` | Tên sản phẩm |
| `category` | `text` | Nhóm sản phẩm |
| `brand` | `text` | Thương hiệu (có thể `NULL`) |
| `list_price` | `numeric(14,2)` | Giá niêm yết (VNĐ) |
| `unit_cost` | `numeric(14,2)` | Giá vốn đơn vị (**Chỉ `manager` được xem**) |
| `is_active` | `boolean` | Trạng thái còn kinh doanh |

### 2.3. `orders` (Đơn hàng)
| Cột | Kiểu dữ liệu | Mô tả & Quy tắc |
|---|---|---|
| `id` | `uuid` (PK) | Mã định danh đơn hàng |
| `tenant_id` | `uuid` (FK) | Đơn vị sở hữu |
| `order_code` | `text` | Mã đơn hàng |
| `customer_id` | `uuid` (FK) | Tham chiếu `customers.id` |
| `order_date` | `date` | Ngày đặt hàng |
| `channel` | `text` | Kênh bán (`Online`, `Store`, `B2B`, có thể `NULL`) |
| `status` | `text` | `completed` \| `cancelled` \| `returned` \| `processing` |
| `shipping_fee` | `numeric(14,2)` | Phí vận chuyển |
| `cancel_reason` | `text` | Lý do huỷ đơn (`NULL` nếu không huỷ) |

### 2.4. `order_items` (Chi tiết đơn hàng)
| Cột | Kiểu dữ liệu | Mô tả & Quy tắc |
|---|---|---|
| `id` | `bigserial` (PK) | Mã dòng chi tiết |
| `tenant_id` | `uuid` (FK) | Đơn vị sở hữu |
| `order_id` | `uuid` (FK) | Tham chiếu `orders.id` |
| `product_id` | `uuid` (FK) | Tham chiếu `products.id` |
| `quantity` | `integer` | Số lượng đặt (> 0) |
| `unit_price` | `numeric(14,2)` | Đơn giá bán thực tế tại thời điểm đặt |
| `discount_amount` | `numeric(14,2)` | Chiết khấu dòng hàng (có thể `NULL`, luôn bọc `COALESCE(discount_amount, 0)`) |
| `returned_qty` | `integer` | Số lượng hoàn trả (`0 <= returned_qty <= quantity`) |

### 2.5. `inventory` (Tồn kho)
| Cột | Kiểu dữ liệu | Mô tả & Quy tắc |
|---|---|---|
| `id` | `uuid` (PK) | Mã bản ghi tồn kho |
| `tenant_id` | `uuid` (FK) | Đơn vị sở hữu |
| `product_id` | `uuid` (FK) | Tham chiếu `products.id` |
| `warehouse` | `text` | Kho (`WH-HN`, `WH-HCM`, `WH-DN`) |
| `stock_on_hand` | `integer` | Số lượng tồn thực tế |
| `reserved_qty` | `integer` | Số lượng đang giữ cho đơn chờ giao |
| `reorder_point` | `integer` | Mức tồn tối thiểu cần nhập thêm |
| `last_restocked_at` | `date` | Ngày nhập hàng gần nhất (có thể `NULL`) |

---

## 3. Công thức KPI Chuẩn (PostgreSQL)

1. **Doanh thu gộp (`gross_revenue`)** — Quyền: `manager`, `analyst`
   - `SUM(oi.quantity * oi.unit_price)` với `o.status <> 'cancelled'`
2. **Doanh thu ròng (`net_revenue`)** — Quyền: `manager`, `analyst`
   - `SUM((oi.quantity - COALESCE(oi.returned_qty, 0)) * oi.unit_price - COALESCE(oi.discount_amount, 0))` với `o.status IN ('completed', 'returned')`
   - Quy ước làm tròn: 2 chữ số thập phân (VNĐ hiển thị nguyên hoặc 2 số thập phân thống nhất khi kiểm thử).
3. **Lợi nhuận gộp (`gross_profit`)** — Quyền: **Chỉ `manager`**
   - `SUM((oi.quantity - COALESCE(oi.returned_qty, 0)) * (oi.unit_price - p.unit_cost) - COALESCE(oi.discount_amount, 0))` với `o.status IN ('completed', 'returned')`
4. **Biên lợi nhuận gộp (`gross_margin`)** — Quyền: **Chỉ `manager`**
   - `ROUND(gross_profit / NULLIF(net_revenue, 0) * 100, 2)` (%)
5. **Số đơn hàng hợp lệ (`order_count`)** — Quyền: `manager`, `analyst`
   - `COUNT(DISTINCT o.id)` với `o.status IN ('completed', 'returned')`
6. **Giá trị đơn trung bình (`aov`)** — Quyền: `manager`, `analyst`
   - `ROUND(net_revenue / NULLIF(COUNT(DISTINCT o.id), 0), 2)`
7. **Tỷ lệ huỷ đơn (`cancel_rate`)** — Quyền: `manager`, `analyst`
   - `ROUND(COUNT(*) FILTER (WHERE o.status = 'cancelled')::numeric / NULLIF(COUNT(*), 0) * 100, 2)` (%)
8. **Tỷ lệ hoàn trả sản phẩm (`return_rate`)** — Quyền: `manager`, `analyst`
   - `ROUND(SUM(COALESCE(oi.returned_qty, 0))::numeric / NULLIF(SUM(oi.quantity), 0) * 100, 2)` (%) trên đơn `o.status <> 'cancelled'`
9. **Tồn kho khả dụng (`available_stock`)** — Quyền: `manager`, `analyst`
   - `SUM(i.stock_on_hand - COALESCE(i.reserved_qty, 0))`
10. **Cảnh báo tồn kho thấp (`low_stock_skus`)** — Quyền: `manager`, `analyst`
    - `COUNT(*) FILTER (WHERE i.stock_on_hand <= i.reorder_point)`

---

## 4. Quy tắc Xử lý Dữ liệu Thiếu & Câu hỏi Mơ hồ

- Mọi phép tổng hợp số học trên cột có thể `NULL` (`discount_amount`, `reserved_qty`, `returned_qty`) phải dùng `COALESCE(col, 0)`.
- Mọi phép nhóm theo cột phân loại có thể `NULL` (`region`, `segment`, `brand`, `channel`) cần nhóm rõ nhãn `COALESCE(col, 'Chưa xác định')` thay vì âm thầm loại bỏ dòng.
- Phân biệt rõ **không có dữ liệu (0 dòng trả về)** với **giá trị bằng 0**.
- Các yêu cầu mơ hồ (ví dụ: *"doanh số tốt nhất"*, *"bán chạy nhất"* nhưng thiếu chỉ tiêu cụ thể hoặc thiếu kỳ thời gian) phải **hỏi lại làm rõ** trước khi sinh SQL.
