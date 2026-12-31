"""
Dịch vụ xuất báo cáo định dạng Excel (.xlsx) đa sheet và CSV (UTF-8 BOM).
- Bảo vệ chống Excel Formula Injection (CSV/XLSX injection) với các chuỗi bắt đầu bằng =, +, -, @.
- Định dạng bảng chuyên nghiệp theo bảng màu Blitz AI (#1E40AF, zebra #F8FAFC, auto-fit width, freeze header).
- Hỗ trợ 2 chế độ:
  1. Báo cáo Tổng quan KPI đa sheet (Tổng quan, Xu hướng tháng, Nhóm sản phẩm, Kênh & Khu vực, Top sản phẩm & Tồn kho).
  2. Xuất kết quả truy vấn phân tích từ Trợ lý AI / Truy vấn đã lưu kèm sheet Kiểm chứng SQL.
"""

from __future__ import annotations

import csv
from datetime import datetime, timezone
import io
import re
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")

_HEADER_FILL = PatternFill(start_color="1E40AF", end_color="1E40AF", fill_type="solid")
_SUBHEADER_FILL = PatternFill(start_color="EFF6FF", end_color="EFF6FF", fill_type="solid")
_ZEBRA_FILL = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
_HEADER_FONT = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
_TITLE_FONT = Font(name="Calibri", size=14, bold=True, color="1E3A8A")
_SUBTITLE_FONT = Font(name="Calibri", size=10, italic=True, color="475569")
_SECTION_FONT = Font(name="Calibri", size=11, bold=True, color="1E40AF")
_BODY_FONT = Font(name="Calibri", size=10, color="0F172A")
_BOLD_BODY_FONT = Font(name="Calibri", size=10, bold=True, color="0F172A")

_THIN_SIDE = Side(style="thin", color="CBD5E1")
_CELL_BORDER = Border(left=_THIN_SIDE, right=_THIN_SIDE, top=_THIN_SIDE, bottom=_THIN_SIDE)


def sanitize_cell_value(val: Any) -> Any:
    """Chống Excel Formula Injection khi giá trị chuỗi bắt đầu bằng ký tự công thức."""
    if isinstance(val, str) and val.startswith(_FORMULA_PREFIXES):
        return "'" + val
    return val


def slugify_filename(text: str, default: str = "blitz_ai_report") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", text.strip()).strip("_").lower()
    return cleaned[:48] or default


def _infer_number_format(col_name: str, value: Any) -> str | None:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return None
    lower = col_name.lower()
    if any(k in lower for k in ("rate", "margin", "pct", "percent", "ty_le", "bien")):
        return '0.00"%"'
    if any(k in lower for k in ("revenue", "profit", "cost", "aov", "price", "discount", "doanh_thu", "loi_nhuan")):
        return "#,##0"
    if isinstance(value, float) and not value.is_integer():
        return "#,##0.00"
    return "#,##0"


def _write_styled_table(
    ws: Any,
    *,
    start_row: int,
    columns: list[str],
    rows: list[dict[str, Any]],
    headers_map: dict[str, str] | None = None,
) -> int:
    """Ghi bảng dữ liệu có style, border, number format và trả về dòng kế tiếp."""
    headers = [headers_map.get(c, c) if headers_map else c for c in columns]

    for col_idx, header_text in enumerate(headers, start=1):
        cell = ws.cell(row=start_row, column=col_idx, value=sanitize_cell_value(header_text))
        cell.fill = _HEADER_FILL
        cell.font = _HEADER_FONT
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = _CELL_BORDER
    ws.row_dimensions[start_row].height = 24

    current_row = start_row + 1
    if not rows:
        empty_cell = ws.cell(row=current_row, column=1, value="(Không có dữ liệu phù hợp bộ lọc)")
        empty_cell.font = _SUBTITLE_FONT
        return current_row + 2

    for r_idx, row_data in enumerate(rows):
        is_even = r_idx % 2 == 1
        for col_idx, col_key in enumerate(columns, start=1):
            raw_val = row_data.get(col_key)
            val = sanitize_cell_value(raw_val)
            cell = ws.cell(row=current_row, column=col_idx, value=val)
            cell.font = _BODY_FONT
            cell.border = _CELL_BORDER
            if is_even:
                cell.fill = _ZEBRA_FILL

            num_fmt = _infer_number_format(col_key, raw_val)
            if num_fmt:
                cell.number_format = num_fmt
                cell.alignment = Alignment(horizontal="right", vertical="center")
            else:
                cell.alignment = Alignment(horizontal="left", vertical="center")
        current_row += 1

    return current_row + 1


def _autofit_columns(ws: Any, min_width: int = 12, max_width: int = 44) -> None:
    for col_cells in ws.columns:
        col_letter = get_column_letter(col_cells[0].column)
        max_len = 0
        for cell in col_cells:
            val_str = "" if cell.value is None else str(cell.value)
            # Lấy dòng dài nhất nếu có xuống dòng
            longest_line = max((len(line) for line in val_str.splitlines()), default=0)
            if longest_line > max_len:
                max_len = longest_line
        ws.column_dimensions[col_letter].width = max(min_width, min(max_len + 4, max_width))


def build_query_csv_bytes(
    *,
    columns: list[str],
    rows: list[dict[str, Any]],
) -> bytes:
    """Sinh file CSV UTF-8 BOM an toàn chống Formula Injection."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([sanitize_cell_value(c) for c in columns])
    for row in rows:
        writer.writerow([sanitize_cell_value(row.get(c, "")) for c in columns])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


def build_query_xlsx_bytes(
    *,
    title: str,
    tenant_name: str,
    user_email: str,
    user_role: str,
    columns: list[str],
    rows: list[dict[str, Any]],
    sql: str | None = None,
    filters_applied: list[str] | None = None,
    question: str | None = None,
) -> bytes:
    """Sinh Excel workbook (.xlsx) 2 sheet: Dữ liệu truy vấn + Kiểm chứng SQL & Ngữ cảnh."""
    wb = Workbook()
    ws_data = wb.active
    ws_data.title = "Du_Lieu_Truy_Van"

    exported_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")

    ws_data["A1"] = sanitize_cell_value(title or "Báo cáo phân tích Blitz AI")
    ws_data["A1"].font = _TITLE_FONT
    ws_data["A2"] = (
        f"Đơn vị: {tenant_name} | Vai trò: {user_role.upper()} | "
        f"Người xuất: {user_email} | Xuất lúc: {exported_at}"
    )
    ws_data["A2"].font = _SUBTITLE_FONT

    _write_styled_table(ws_data, start_row=4, columns=columns, rows=rows)
    ws_data.freeze_panes = "A5"
    _autofit_columns(ws_data)

    # Sheet 2: Thông tin kiểm chứng SQL & bộ lọc
    ws_meta = wb.create_sheet(title="Kiem_Chung_SQL")
    ws_meta["A1"] = "THÔNG TIN KIỂM CHỨNG TRUY VẤN"
    ws_meta["A1"].font = _TITLE_FONT

    meta_rows = [
        ("Tiêu đề báo cáo", title or "Báo cáo truy vấn AI"),
        ("Đơn vị (Tenant)", tenant_name),
        ("Người xuất", f"{user_email} ({user_role.upper()})"),
        ("Thời điểm xuất", exported_at),
        ("Số bản ghi xuất", len(rows)),
        ("Câu hỏi gốc", question or "—"),
        ("Bộ lọc áp dụng", " · ".join(filters_applied or []) or "Mặc định theo đơn vị"),
        ("Câu lệnh SQL (bi_readonly + RLS)", sql or "Không có SQL đính kèm"),
    ]
    for idx, (label, value) in enumerate(meta_rows, start=3):
        c1 = ws_meta.cell(row=idx, column=1, value=label)
        c1.font = _BOLD_BODY_FONT
        c1.fill = _SUBHEADER_FILL
        c1.border = _CELL_BORDER
        c1.alignment = Alignment(vertical="top")

        c2 = ws_meta.cell(row=idx, column=2, value=sanitize_cell_value(value))
        c2.font = _BODY_FONT
        c2.border = _CELL_BORDER
        c2.alignment = Alignment(wrap_text=True, vertical="top")

    ws_meta.column_dimensions["A"].width = 32
    ws_meta.column_dimensions["B"].width = 86

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def build_dashboard_xlsx_bytes(
    *,
    dashboard_data: dict[str, Any],
    user_email: str,
) -> bytes:
    """Sinh Excel workbook đa sheet cho Báo cáo Tổng quan KPI của Tenant."""
    wb = Workbook()
    tenant_name = str(dashboard_data.get("tenant_name") or "Tenant")
    role = str(dashboard_data.get("role") or "analyst")
    is_manager = role == "manager"
    filters = dashboard_data.get("filters") or {}
    summary = dashboard_data.get("summary") or {}
    exported_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")

    # Sheet 1: Tổng quan KPI
    ws_sum = wb.active
    ws_sum.title = "Tong_Quan_KPI"
    ws_sum["A1"] = f"BÁO CÁO TỔNG QUAN KPI — {tenant_name.upper()}"
    ws_sum["A1"].font = _TITLE_FONT
    ws_sum["A2"] = (
        f"Kỳ phân tích: {filters.get('months', 12)} tháng "
        f"({filters.get('start_date') or 'N/A'} → {filters.get('end_date') or 'N/A'}) | "
        f"Kênh bán: {filters.get('channel', 'all')} | Vai trò: {role.upper()} | "
        f"Xuất lúc: {exported_at} bởi {user_email}"
    )
    ws_sum["A2"].font = _SUBTITLE_FONT

    kpi_rows: list[dict[str, Any]] = [
        {"chi_tieu": "Doanh thu gộp (Gross Revenue)", "gia_tri": summary.get("gross_revenue", 0), "don_vi": "VNĐ"},
        {"chi_tieu": "Doanh thu ròng (Net Revenue)", "gia_tri": summary.get("net_revenue", 0), "don_vi": "VNĐ"},
    ]
    if is_manager:
        kpi_rows.extend(
            [
                {"chi_tieu": "Lợi nhuận gộp (Gross Profit)", "gia_tri": summary.get("gross_profit", 0), "don_vi": "VNĐ"},
                {"chi_tieu": "Biên lợi nhuận gộp (Gross Margin)", "gia_tri": summary.get("gross_margin", 0), "don_vi": "%"},
            ]
        )
    kpi_rows.extend(
        [
            {"chi_tieu": "Số đơn hàng hợp lệ (Order Count)", "gia_tri": summary.get("order_count", 0), "don_vi": "đơn"},
            {"chi_tieu": "Tổng đơn phát sinh (mọi trạng thái)", "gia_tri": summary.get("total_orders", 0), "don_vi": "đơn"},
            {"chi_tieu": "Giá trị đơn trung bình (AOV)", "gia_tri": summary.get("aov", 0), "don_vi": "VNĐ"},
            {"chi_tieu": "Tỷ lệ huỷ đơn (Cancel Rate)", "gia_tri": summary.get("cancel_rate", 0), "don_vi": "%"},
            {"chi_tieu": "Tỷ lệ hoàn trả sản phẩm (Return Rate)", "gia_tri": summary.get("return_rate", 0), "don_vi": "%"},
            {"chi_tieu": "Tồn kho khả dụng (Available Stock)", "gia_tri": summary.get("available_stock", 0), "don_vi": "sản phẩm"},
            {"chi_tieu": "Mục tồn kho dưới ngưỡng đặt hàng", "gia_tri": summary.get("low_stock_skus", 0), "don_vi": "dòng kho"},
        ]
    )

    _write_styled_table(
        ws_sum,
        start_row=4,
        columns=["chi_tieu", "gia_tri", "don_vi"],
        rows=kpi_rows,
        headers_map={"chi_tieu": "Chỉ tiêu KPI", "gia_tri": "Giá trị", "don_vi": "Đơn vị"},
    )
    ws_sum.freeze_panes = "A5"
    _autofit_columns(ws_sum)

    # Sheet 2: Xu hướng theo tháng
    ws_month = wb.create_sheet(title="Xu_Huong_Thang")
    ws_month["A1"] = "XU HƯỚNG KINH DOANH THEO THÁNG"
    ws_month["A1"].font = _TITLE_FONT
    month_cols = ["month", "net_revenue", "gross_profit", "order_count"] if is_manager else ["month", "net_revenue", "order_count"]
    _write_styled_table(
        ws_month,
        start_row=3,
        columns=month_cols,
        rows=dashboard_data.get("monthly_trend") or [],
        headers_map={
            "month": "Tháng",
            "net_revenue": "Doanh thu ròng (VNĐ)",
            "gross_profit": "Lợi nhuận gộp (VNĐ)",
            "order_count": "Số đơn hợp lệ",
        },
    )
    ws_month.freeze_panes = "A4"
    _autofit_columns(ws_month)

    # Sheet 3: Nhóm sản phẩm
    ws_cat = wb.create_sheet(title="Nhom_San_Pham")
    ws_cat["A1"] = "PHÂN TÍCH THEO NHÓM SẢN PHẨM"
    ws_cat["A1"].font = _TITLE_FONT
    cat_cols = ["category", "net_revenue", "gross_profit", "units_sold"] if is_manager else ["category", "net_revenue", "units_sold"]
    _write_styled_table(
        ws_cat,
        start_row=3,
        columns=cat_cols,
        rows=dashboard_data.get("by_category") or [],
        headers_map={
            "category": "Nhóm sản phẩm",
            "net_revenue": "Doanh thu ròng (VNĐ)",
            "gross_profit": "Lợi nhuận gộp (VNĐ)",
            "units_sold": "Số lượng thực bán",
        },
    )
    ws_cat.freeze_panes = "A4"
    _autofit_columns(ws_cat)

    # Sheet 4: Kênh bán & Khu vực
    ws_ch = wb.create_sheet(title="Kenh_Va_Khu_Vuc")
    ws_ch["A1"] = "CƠ CẤU THEO KÊNH BÁN HÀNG"
    ws_ch["A1"].font = _SECTION_FONT
    next_row = _write_styled_table(
        ws_ch,
        start_row=2,
        columns=["channel", "net_revenue", "order_count"],
        rows=dashboard_data.get("by_channel") or [],
        headers_map={
            "channel": "Kênh bán",
            "net_revenue": "Doanh thu ròng (VNĐ)",
            "order_count": "Số đơn hợp lệ",
        },
    )
    ws_ch.cell(row=next_row, column=1, value="PHÂN BỔ THEO KHU VỰC KHÁCH HÀNG").font = _SECTION_FONT
    _write_styled_table(
        ws_ch,
        start_row=next_row + 1,
        columns=["region", "net_revenue", "order_count", "active_customers"],
        rows=dashboard_data.get("by_region") or [],
        headers_map={
            "region": "Khu vực",
            "net_revenue": "Doanh thu ròng (VNĐ)",
            "order_count": "Số đơn hợp lệ",
            "active_customers": "Khách hàng phát sinh đơn",
        },
    )
    _autofit_columns(ws_ch)

    # Sheet 5: Top sản phẩm & Cảnh báo tồn kho
    ws_ops = wb.create_sheet(title="San_Pham_Va_Ton_Kho")
    ws_ops["A1"] = "TOP SẢN PHẨM DOANH THU CAO NHẤT"
    ws_ops["A1"].font = _SECTION_FONT
    next_row = _write_styled_table(
        ws_ops,
        start_row=2,
        columns=["sku", "product_name", "category", "net_revenue", "units_sold"],
        rows=dashboard_data.get("top_products") or [],
        headers_map={
            "sku": "SKU",
            "product_name": "Tên sản phẩm",
            "category": "Nhóm hàng",
            "net_revenue": "Doanh thu ròng (VNĐ)",
            "units_sold": "SL thực bán",
        },
    )
    ws_ops.cell(row=next_row, column=1, value="CẢNH BÁO TỒN KHO DƯỚI NGƯỠNG ĐẶT HÀNG").font = _SECTION_FONT
    _write_styled_table(
        ws_ops,
        start_row=next_row + 1,
        columns=["sku", "product_name", "warehouse", "stock_on_hand", "reserved_qty", "available_stock", "reorder_point"],
        rows=dashboard_data.get("low_stock_items") or [],
        headers_map={
            "sku": "SKU",
            "product_name": "Tên sản phẩm",
            "warehouse": "Kho",
            "stock_on_hand": "Tồn thực tế",
            "reserved_qty": "Đang giữ",
            "available_stock": "Khả dụng",
            "reorder_point": "Ngưỡng đặt hàng",
        },
    )
    _autofit_columns(ws_ops)

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def build_dashboard_csv_bytes(dashboard_data: dict[str, Any]) -> bytes:
    """Sinh file CSV tổng hợp xu hướng tháng từ Dashboard KPI."""
    is_manager = dashboard_data.get("role") == "manager"
    columns = (
        ["month", "net_revenue", "gross_profit", "order_count"]
        if is_manager
        else ["month", "net_revenue", "order_count"]
    )
    rows = dashboard_data.get("monthly_trend") or []
    return build_query_csv_bytes(columns=columns, rows=rows)
