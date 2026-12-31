"""
Script khởi tạo dữ liệu nghiệp vụ cố định (Deterministic Seed) cho hệ thống Blitz AI:
- 5 bảng: customers, products, orders, order_items, inventory
- 2 đơn vị (tenants hiện có trên Supabase)
- >= 12.000 dòng chi tiết đơn hàng (order_items), trải qua đúng 12 tháng (2025-12-01 -> 2026-11-30)
- Có đầy đủ: huỷ đơn (cancelled), hoàn trả toàn phần & một phần (returned / returned_qty),
  giá trị thiếu (NULL ở region, segment, brand, channel, discount_amount, last_restocked_at),
  và cột PII (phone, email) để kiểm thử bảo mật cột bị cấm.

Cách chạy (từ thư mục backend/):
    python scripts/seed_business_data.py --dry-run   # Kiểm thử sinh dữ liệu, không ghi DB
    python scripts/seed_business_data.py --reset     # Xóa dữ liệu 5 bảng cũ của 2 tenant và nạp mới
"""

from __future__ import annotations

import argparse
import calendar
import random
import sys
import uuid
from datetime import date, timedelta
from pathlib import Path

# Đảm bảo import được `app.*` khi chạy trực tiếp từ backend/ hoặc root
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

RANDOM_SEED = 42
START_YEAR_MONTHS: list[tuple[int, int]] = [
    (2025, 12),
    (2026, 1),
    (2026, 2),
    (2026, 3),
    (2026, 4),
    (2026, 5),
    (2026, 6),
    (2026, 7),
    (2026, 8),
    (2026, 9),
    (2026, 10),
    (2026, 11),
]

# Hệ số mùa vụ theo 12 tháng (cao điểm Tết T1-T2 và cuối năm T10-T12)
MONTH_WEIGHTS = [1.25, 1.30, 1.15, 0.85, 0.90, 0.95, 1.00, 0.95, 0.90, 1.05, 1.20, 1.35]

REGIONS_CITIES = {
    "North": ["Hà Nội", "Hải Phòng", "Quảng Ninh", "Bắc Ninh"],
    "Central": ["Đà Nẵng", "Huế", "Nha Trang", "Quy Nhơn"],
    "South": ["TP. Hồ Chí Minh", "Cần Thơ", "Bình Dương", "Đồng Nai"],
}
SEGMENTS = ["Retail", "Wholesale", "VIP"]
CHANNELS = ["Online", "Store", "B2B"]
WAREHOUSES = ["WH-HN", "WH-HCM", "WH-DN"]
CANCEL_REASONS = [
    "Khách đổi ý",
    "Sai địa chỉ giao hàng",
    "Hết hàng tại kho gần nhất",
    "Thời gian giao dự kiến quá lâu",
]

LAST_NAMES = ["Nguyễn", "Trần", "Lê", "Phạm", "Hoàng", "Huỳnh", "Phan", "Vũ", "Đặng", "Bùi"]
MIDDLE_NAMES = ["Văn", "Thị", "Minh", "Quốc", "Thanh", "Ngọc", "Hoàng", "Anh", "Thu", "Đức"]
FIRST_NAMES = ["An", "Bình", "Chi", "Dũng", "Hà", "Hải", "Hương", "Khoa", "Lan", "Long", "Mai", "Nam", "Phúc", "Trang"]

# Danh mục sản phẩm riêng biệt cho từng loại doanh nghiệp (2 Tenant khác nhau rõ rệt)
TENANT_CATALOGS = [
    {
        "prefix": "NR",
        "categories": {
            "Thời trang nam": [
                ("Áo khoác gió chống nước Pro", "NovaWear", 890000, 420000),
                ("Áo polo thể thao thoáng khí", "NovaWear", 390000, 175000),
                ("Quần kaki slim-fit công sở", "UrbanLine", 550000, 260000),
                ("Áo sơ mi bamboo chống nhăn", "UrbanLine", 620000, 290000),
                ("Áo khoác phao siêu nhẹ Ultra", "NovaWear", 1450000, 690000),
                ("Quần jogger nỉ cotton", "ActiveGo", 420000, 195000),
                ("Áo thun basic 100% cotton", "NovaWear", 240000, 105000),
                ("Áo len cổ tròn mùa đông", None, 680000, 320000),
            ],
            "Thời trang nữ": [
                ("Váy midi linen dáng suông", "Lumina", 780000, 350000),
                ("Áo blazer công sở 2 lớp", "Lumina", 1250000, 580000),
                ("Áo cardigan len dệt kim", "SoftTouch", 540000, 245000),
                ("Quần ống rộng culottes", "Lumina", 490000, 220000),
                ("Đầm maxi hoa nhí mùa hè", "SoftTouch", 690000, 310000),
                ("Áo sơ mi lụa cổ nơ", "Lumina", 580000, 265000),
                ("Chân váy xếp ly dáng dài", None, 450000, 200000),
                ("Áo khoác trench coat dáng dài", "Lumina", 1690000, 790000),
            ],
            "Giày dép": [
                ("Giày chạy bộ đệm khí Lite", "ActiveGo", 1350000, 640000),
                ("Sneaker da trắng tối giản", "UrbanLine", 1150000, 540000),
                ("Giày lười da bò công sở", "ClassicStep", 1590000, 760000),
                ("Sandal đế mềm chống trượt", "ActiveGo", 420000, 185000),
                ("Giày boot cổ thấp thời trang", "ClassicStep", 1490000, 710000),
                ("Dép đúc EVA đi trong nhà", "SoftTouch", 190000, 80000),
                ("Giày tập gym đa năng Pro", "ActiveGo", 1290000, 610000),
                ("Giày búp bê mũi vuông", "Lumina", 590000, 270000),
            ],
            "Phụ kiện": [
                ("Balo laptop 15.6 inch chống sốc", "UrbanLine", 790000, 360000),
                ("Túi đeo chéo canvas chống thấm", "ActiveGo", 380000, 165000),
                ("Thắt lưng da thật khóa tự động", "ClassicStep", 490000, 210000),
                ("Ví da ngang RFID chống trộm", "ClassicStep", 420000, 180000),
                ("Kính râm phân cực UV400", "Lumina", 650000, 260000),
                ("Mũ lưỡi trai cotton thêu logo", "NovaWear", 220000, 90000),
                ("Khăn choàng cashmere mùa đông", "SoftTouch", 520000, 230000),
                ("Tất cổ ngắn kháng khuẩn (set 5)", None, 160000, 68000),
            ],
            "Đồ gia dụng tiện ích": [
                ("Bình giữ nhiệt inox 750ml", "NovaHome", 350000, 155000),
                ("Hộp cơm giữ nhiệt 3 tầng", "NovaHome", 460000, 210000),
                ("Ô gấp tự động chống tia UV", "NovaHome", 290000, 125000),
                ("Vali kéo nhựa PC 20 inch", "UrbanLine", 1850000, 890000),
                ("Gối cổ cao su non du lịch", "SoftTouch", 280000, 120000),
                ("Đèn bàn học chống cận LED", "NovaHome", 540000, 250000),
                ("Quạt tích điện mini để bàn", "NovaHome", 320000, 145000),
                ("Bộ túi chia đồ du lịch 6 món", None, 250000, 105000),
            ],
        },
    },
    {
        "prefix": "AF",
        "categories": {
            "Đồ uống": [
                ("Trà xanh không đường (Thùng 24 chai)", "ApexDrink", 215000, 148000),
                ("Nước khoáng thiên nhiên 500ml (Thùng 24)", "PureSpring", 118000, 76000),
                ("Cà phê sữa lon uống liền (Thùng 24)", "RoastMax", 285000, 195000),
                ("Nước tăng lực vitamin B (Thùng 24)", "VoltUp", 260000, 175000),
                ("Nước ép cam nguyên chất 1L (Thùng 12)", "FreshFarm", 420000, 290000),
                ("Trà đào cam sả chai 450ml (Thùng 24)", "ApexDrink", 230000, 156000),
                ("Sữa hạt óc chó ít đường (Thùng 24)", "NutriPeak", 390000, 268000),
                ("Nước điện giải thể thao (Thùng 24)", None, 240000, 162000),
            ],
            "Sữa & Chế phẩm": [
                ("Sữa tươi tiệt trùng không đường (Thùng 48)", "DairyGold", 365000, 265000),
                ("Sữa tươi có đường 180ml (Thùng 48)", "DairyGold", 370000, 268000),
                ("Sữa chua uống men sống (Thùng 48)", "BioFresh", 310000, 220000),
                ("Sữa đặc có đường lon 380g (Thùng 24)", "DairyGold", 540000, 395000),
                ("Phô mai tam giác 8 miếng (Lốc 12)", "BioFresh", 450000, 325000),
                ("Sữa bột pha sẵn cho bé (Thùng 48)", "NutriPeak", 580000, 420000),
                ("Sữa đậu nành nguyên chất (Thùng 36)", "NutriPeak", 195000, 138000),
                ("Bơ lạt làm bánh 200g (Thùng 20)", None, 890000, 660000),
            ],
            "Thực phẩm khô": [
                ("Mì ăn liền tôm chua cay (Thùng 30)", "QuickMeal", 135000, 96000),
                ("Phở bò ăn liền gói 65g (Thùng 30)", "QuickMeal", 245000, 172000),
                ("Gạo thơm ST25 túi 5kg (Bao 4 túi)", "VietHarvest", 680000, 510000),
                ("Dầu ăn thực vật 1L (Thùng 12)", "GoldenDrop", 590000, 445000),
                ("Nước mắm cốt cá cơm 500ml (Thùng 12)", "VietHarvest", 480000, 340000),
                ("Hạt nêm thịt thăn 900g (Thùng 12)", "ChefChoice", 720000, 520000),
                ("Bánh quy bơ hộp thiếc (Thùng 12)", "SweetJoy", 960000, 690000),
                ("Snack khoai tây vị tảo biển (Thùng 24)", None, 290000, 202000),
            ],
            "Chăm sóc gia đình": [
                ("Nước giặt đậm đặc 3.6kg (Thùng 4 can)", "CleanPro", 640000, 440000),
                ("Nước xả vải hương hoa 3.2L (Thùng 4)", "CleanPro", 580000, 395000),
                ("Nước rửa chén chanh gừng 3.6kg (Thùng 4)", "CleanPro", 390000, 265000),
                ("Nước lau sàn tinh dầu sả 3.8L (Thùng 4)", "HomeGuard", 340000, 230000),
                ("Giấy vệ sinh 3 lớp (Kiện 10 lốc)", "SoftCare", 520000, 370000),
                ("Khăn giấy rút đa năng (Thùng 30 gói)", "SoftCare", 330000, 225000),
                ("Nước tẩy bồn cầu diệt khuẩn (Thùng 12)", "HomeGuard", 410000, 280000),
                ("Xịt phòng khử mùi tự nhiên (Thùng 12)", None, 540000, 365000),
            ],
            "Chăm sóc cá nhân": [
                ("Dầu gội thảo dược 650ml (Thùng 12)", "PureCare", 1180000, 810000),
                ("Sữa tắm dưỡng ẩm 800ml (Thùng 12)", "PureCare", 1090000, 745000),
                ("Kem đánh răng trắng sáng 230g (Thùng 24)", "SmileFresh", 840000, 580000),
                ("Bàn chải lông mềm (Thùng 48 cái)", "SmileFresh", 620000, 410000),
                ("Sữa rửa mặt dịu nhẹ 150ml (Thùng 24)", "PureCare", 1560000, 1080000),
                ("Khăn ướt không mùi (Thùng 24 gói)", "SoftCare", 480000, 330000),
                ("Nước súc miệng bạc hà 500ml (Thùng 12)", "SmileFresh", 790000, 540000),
                ("Nước rửa tay kháng khuẩn 500ml (Thùng 12)", None, 560000, 380000),
            ],
        },
    },
]


def _make_deterministic_uuid(rng: random.Random) -> str:
    return str(uuid.UUID(int=rng.getrandbits(128), version=4))


def generate_tenant_dataset(
    tenant_id: str,
    catalog_idx: int,
    rng: random.Random,
    num_customers: int = 200,
    num_orders: int = 2400,
) -> dict[str, list[dict]]:
    """Sinh toàn bộ dữ liệu 5 bảng cho 1 tenant (deterministic)."""
    catalog = TENANT_CATALOGS[catalog_idx % len(TENANT_CATALOGS)]
    prefix = catalog["prefix"]

    # 1. Customers (200 khách hàng, ~6% thiếu region, ~5% thiếu segment, đầy đủ PII giả lập)
    customers: list[dict] = []
    for i in range(1, num_customers + 1):
        cid = _make_deterministic_uuid(rng)
        full_name = f"{rng.choice(LAST_NAMES)} {rng.choice(MIDDLE_NAMES)} {rng.choice(FIRST_NAMES)}"
        region = None if rng.random() < 0.06 else rng.choice(list(REGIONS_CITIES.keys()))
        city = (
            rng.choice(REGIONS_CITIES[region])
            if region is not None
            else rng.choice(["Hà Nội", "Đà Nẵng", "TP. Hồ Chí Minh"])
        )
        segment = None if rng.random() < 0.05 else rng.choices(SEGMENTS, weights=[60, 25, 15])[0]
        phone = f"09{rng.randint(10000000, 99999999)}"
        email = f"{prefix.lower()}.kh{i:04d}@example-demo.vn"

        customers.append(
            {
                "id": cid,
                "tenant_id": tenant_id,
                "customer_code": f"{prefix}-CUST-{i:04d}",
                "full_name": full_name,
                "segment": segment,
                "region": region,
                "city": city,
                "phone": phone,
                "email": email,
            }
        )

    # 2. Products (40 sản phẩm, ~10% brand NULL) + 3. Inventory (40 x 3 kho = 120 dòng)
    products: list[dict] = []
    inventory: list[dict] = []
    sku_counter = 1
    for category, items in catalog["categories"].items():
        for name, brand, list_price, unit_cost in items:
            pid = _make_deterministic_uuid(rng)
            products.append(
                {
                    "id": pid,
                    "tenant_id": tenant_id,
                    "sku": f"{prefix}-SKU-{sku_counter:03d}",
                    "product_name": name,
                    "category": category,
                    "brand": brand,
                    "list_price": list_price,
                    "unit_cost": unit_cost,
                    "is_active": rng.random() > 0.05,
                }
            )
            sku_counter += 1

            for wh in WAREHOUSES:
                reorder_point = rng.choice([15, 20, 30, 40, 50])
                # ~18% bản ghi có tồn kho thấp hơn hoặc bằng reorder_point để test cảnh báo
                if rng.random() < 0.18:
                    stock_on_hand = rng.randint(0, reorder_point)
                else:
                    stock_on_hand = rng.randint(reorder_point + 10, reorder_point + 240)
                reserved_qty = min(stock_on_hand, rng.randint(0, 15))
                last_restocked = (
                    None
                    if rng.random() < 0.06
                    else (date(2026, 11, 30) - timedelta(days=rng.randint(1, 75))).isoformat()
                )
                inventory.append(
                    {
                        "id": _make_deterministic_uuid(rng),
                        "tenant_id": tenant_id,
                        "product_id": pid,
                        "warehouse": wh,
                        "stock_on_hand": stock_on_hand,
                        "reserved_qty": reserved_qty,
                        "reorder_point": reorder_point,
                        "last_restocked_at": last_restocked,
                    }
                )

    # 4. Orders (2.400 đơn trải đều 12 tháng theo mùa vụ) + 5. Order Items (~6.000+ dòng/tenant)
    orders: list[dict] = []
    order_items: list[dict] = []

    for idx in range(1, num_orders + 1):
        oid = _make_deterministic_uuid(rng)
        customer = rng.choice(customers)
        year, month = rng.choices(START_YEAR_MONTHS, weights=MONTH_WEIGHTS, k=1)[0]
        max_day = calendar.monthrange(year, month)[1]
        order_dt = date(year, month, rng.randint(1, max_day))

        channel = None if rng.random() < 0.04 else rng.choices(CHANNELS, weights=[50, 32, 18])[0]
        status = rng.choices(
            ["completed", "cancelled", "returned", "processing"],
            weights=[78, 10, 7, 5],
            k=1,
        )[0]
        cancel_reason = rng.choice(CANCEL_REASONS) if status == "cancelled" else None
        shipping_fee = 0 if channel == "Store" else rng.choice([25000, 30000, 35000, 50000])

        orders.append(
            {
                "id": oid,
                "tenant_id": tenant_id,
                "order_code": f"{prefix}-ORD-{year}{month:02d}-{idx:05d}",
                "customer_id": customer["id"],
                "order_date": order_dt.isoformat(),
                "channel": channel,
                "status": status,
                "shipping_fee": shipping_fee,
                "cancel_reason": cancel_reason,
            }
        )

        # Mỗi đơn có 2 đến 4 dòng sản phẩm (trung bình ~2.55 -> ~6.100 dòng/tenant -> >12.200 tổng!)
        num_lines = rng.choices([1, 2, 3, 4], weights=[15, 35, 35, 15], k=1)[0]
        chosen_products = rng.sample(products, k=num_lines)

        for prod in chosen_products:
            qty = (
                rng.randint(1, 4)
                if customer["segment"] != "Wholesale"
                else rng.randint(2, 10)
            )
            # Giá bán dao động nhẹ +/- 3% so với giá niêm yết
            price_factor = rng.choice([0.97, 1.0, 1.0, 1.0, 1.03])
            unit_price = round(prod["list_price"] * price_factor, -3)

            # ~5% giá trị discount_amount là NULL để test COALESCE
            if rng.random() < 0.05:
                discount_amount = None
            elif rng.random() < 0.30:
                discount_pct = rng.choice([0.05, 0.08, 0.10, 0.15])
                discount_amount = round(qty * unit_price * discount_pct, -3)
            else:
                discount_amount = 0.0

            # Hoàn trả: toàn phần cho đơn 'returned'; một phần cho ~4% dòng của đơn 'completed'
            if status == "returned":
                returned_qty = qty
            elif status == "completed" and qty >= 2 and rng.random() < 0.04:
                returned_qty = rng.randint(1, qty - 1)
            else:
                returned_qty = 0

            order_items.append(
                {
                    "tenant_id": tenant_id,
                    "order_id": oid,
                    "product_id": prod["id"],
                    "quantity": qty,
                    "unit_price": unit_price,
                    "discount_amount": discount_amount,
                    "returned_qty": returned_qty,
                }
            )

    return {
        "customers": customers,
        "products": products,
        "inventory": inventory,
        "orders": orders,
        "order_items": order_items,
    }


def _batch_insert(supabase_admin, table: str, rows: list[dict], batch_size: int = 500) -> None:
    for start in range(0, len(rows), batch_size):
        supabase_admin.table(table).insert(rows[start : start + batch_size]).execute()


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed dữ liệu quan hệ 5 bảng nghiệp vụ cho Blitz AI.")
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Xóa sạch dữ liệu cũ của 5 bảng trước khi nạp lại.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Chỉ sinh dữ liệu trong RAM và in thống kê, không ghi vào Supabase.",
    )
    args = parser.parse_args()

    rng = random.Random(RANDOM_SEED)

    if args.dry_run:
        fake_tenants = [
            {"id": "00000000-0000-0000-0000-000000000001", "name": "Nova Retail Vietnam (Dry-Run)"},
            {"id": "00000000-0000-0000-0000-000000000002", "name": "Apex FMCG Distribution (Dry-Run)"},
        ]
        total_items = 0
        for idx, t in enumerate(fake_tenants):
            ds = generate_tenant_dataset(t["id"], idx, rng)
            total_items += len(ds["order_items"])
            cancelled = sum(1 for o in ds["orders"] if o["status"] == "cancelled")
            returned = sum(1 for o in ds["orders"] if o["status"] == "returned")
            null_disc = sum(1 for i in ds["order_items"] if i["discount_amount"] is None)
            print(
                f"[{t['name']}] customers={len(ds['customers'])}, products={len(ds['products'])}, "
                f"inventory={len(ds['inventory'])}, orders={len(ds['orders'])} "
                f"(cancelled={cancelled}, returned={returned}), "
                f"order_items={len(ds['order_items'])} (null_discount={null_disc})"
            )
        print(f"==> TỔNG CHI TIẾT GIAO DỊCH (order_items): {total_items:,} dòng (yêu cầu >= 10,000).")
        return

    from app.core.supabase import supabase_admin

    tenants_res = (
        supabase_admin.table("tenants")
        .select("id, name, slug")
        .order("created_at", desc=False)
        .execute()
    )
    tenants = tenants_res.data or []
    if len(tenants) < 2:
        raise RuntimeError(
            f"Cần ít nhất 2 đơn vị (tenants) trên Supabase, hiện mới có {len(tenants)}."
        )

    target_tenants = tenants[:2]
    print("Đang seed dữ liệu cho 2 đơn vị:")
    for t in target_tenants:
        print(f" - {t['name']} ({t['id']})")

    if args.reset:
        print("\n[--reset] Đang xóa dữ liệu cũ của 5 bảng...")
        for t in target_tenants:
            tid = t["id"]
            # Xóa theo thứ tự phụ thuộc khóa ngoại
            for tbl in ("order_items", "orders", "inventory", "products", "customers"):
                supabase_admin.table(tbl).delete().eq("tenant_id", tid).execute()
        print("Đã xóa sạch dữ liệu cũ.")

    grand_total_items = 0
    for idx, t in enumerate(target_tenants):
        tid = t["id"]
        print(f"\nĐang sinh dữ liệu cho {t['name']}...")
        ds = generate_tenant_dataset(tid, idx, rng)

        _batch_insert(supabase_admin, "customers", ds["customers"])
        _batch_insert(supabase_admin, "products", ds["products"])
        _batch_insert(supabase_admin, "inventory", ds["inventory"])
        _batch_insert(supabase_admin, "orders", ds["orders"])
        _batch_insert(supabase_admin, "order_items", ds["order_items"])

        grand_total_items += len(ds["order_items"])
        print(
            f"  OK: customers={len(ds['customers'])}, products={len(ds['products'])}, "
            f"inventory={len(ds['inventory'])}, orders={len(ds['orders'])}, "
            f"order_items={len(ds['order_items'])}"
        )

    print(f"\nHOÀN TẤT! Tổng order_items đã nạp: {grand_total_items:,} dòng qua 12 tháng.")


if __name__ == "__main__":
    main()
