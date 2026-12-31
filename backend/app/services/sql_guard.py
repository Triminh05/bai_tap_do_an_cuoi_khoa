"""
Lớp kiểm soát an toàn SQL bằng AST Parser (`sqlglot`, dialect=postgres).
Bảo vệ nhiều lớp trước khi chạm tới PostgreSQL:
1. Chỉ cho phép đúng 1 câu lệnh SELECT / WITH (chặn DML, DDL, stacked queries).
2. Allowlist tuyệt đối 5 bảng: customers, products, orders, order_items, inventory.
3. Chặn schema hệ thống (auth, pg_catalog, information_schema) và hàm nguy hiểm (set_config, pg_sleep, ...).
4. Chặn cột PII (phone, email) với mọi role và chặn unit_cost với vai trò analyst.
5. Tự động giới hạn số dòng (LIMIT <= max_rows + 1) để phát hiện vượt ngưỡng kết quả.
"""

from dataclasses import dataclass
import re

import sqlglot
from sqlglot import exp

from app.core.config import settings
from app.core.kpi_dictionary import (
    ALLOWED_TABLES,
    DATA_DICTIONARY,
    FORBIDDEN_COLUMNS_ALL,
    FORBIDDEN_COLUMNS_BY_ROLE,
    RoleType,
)

ALLOWED_TABLE_SET = set(ALLOWED_TABLES)
ALL_KNOWN_BUSINESS_COLUMNS: set[str] = {
    col["name"].lower()
    for tbl in DATA_DICTIONARY
    for col in tbl["columns"]
}

FORBIDDEN_NODE_TYPES = (
    exp.Insert,
    exp.Update,
    exp.Delete,
    exp.Drop,
    exp.Alter,
    exp.Create,
    exp.TruncateTable,
    exp.Grant,
    exp.Revoke,
    exp.Copy,
    exp.Command,
    exp.Set,
    exp.Merge,
    exp.Into,
    exp.Transaction,
    exp.Commit,
    exp.Rollback,
)

# Chặn các hàm hệ thống / side-effect (đặc biệt set_config để ngăn đổi app.current_tenant_id!)
# và các hàm serialize toàn bộ bản ghi (to_jsonb, row_to_json...) để ngăn bypass cột cấm (unit_cost, phone, email).
FORBIDDEN_FUNCTIONS = {
    "set_config",
    "current_setting",
    "pg_sleep",
    "pg_read_file",
    "pg_read_binary_file",
    "pg_ls_dir",
    "pg_stat_file",
    "pg_terminate_backend",
    "pg_cancel_backend",
    "lo_import",
    "lo_export",
    "dblink",
    "dblink_exec",
    "query_to_xml",
    "table_to_xml",
    "cursor_to_xml",
    "xmlforest",
    "row_to_json",
    "to_json",
    "to_jsonb",
    "json_agg",
    "jsonb_agg",
    "record_out",
    "hstore",
}


class SqlValidationError(ValueError):
    """Lỗi vi phạm quy tắc an toàn hoặc phân quyền SQL."""

    def __init__(self, reason: str, code: str = "sql_policy_violation"):
        self.reason = reason
        self.code = code
        super().__init__(reason)


@dataclass(slots=True)
class ValidatedSQL:
    sql: str
    referenced_tables: list[str]
    max_rows: int


def _strip_markdown_fences(raw_sql: str) -> str:
    cleaned = raw_sql.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:sql)?\s*", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def validate_and_rewrite_sql(
    raw_sql: str,
    role: RoleType,
    max_rows: int | None = None,
) -> ValidatedSQL:
    """
    Parse, kiểm tra toàn bộ quy tắc an toàn/RBAC trên AST và áp đặt LIMIT.
    Raise SqlValidationError nếu vi phạm bất kỳ quy tắc nào.
    """
    row_limit = max_rows or settings.sql_max_rows
    cleaned = _strip_markdown_fences(raw_sql).rstrip(";").strip()
    if not cleaned:
        raise SqlValidationError("Câu lệnh SQL rỗng.", code="empty_sql")

    try:
        expressions = sqlglot.parse(cleaned, read="postgres")
    except Exception as exc:
        raise SqlValidationError(
            f"Cú pháp SQL không hợp lệ: {exc}", code="invalid_syntax"
        ) from exc

    expressions = [e for e in expressions if e is not None]
    if len(expressions) != 1:
        raise SqlValidationError(
            "Chỉ cho phép thực thi đúng 1 câu lệnh SELECT duy nhất (chặn stacked queries).",
            code="multiple_statements",
        )

    tree = expressions[0]

    # 1. Chỉ cho phép SELECT hoặc UNION (bao gồm WITH ... SELECT)
    if not isinstance(tree, (exp.Select, exp.Union)):
        raise SqlValidationError(
            "Hệ thống chỉ cho phép truy vấn đọc (SELECT). Mọi yêu cầu sửa/xóa dữ liệu đều bị từ chối.",
            code="write_operation_blocked",
        )

    # 2. Quét toàn bộ AST chặn mọi node DML/DDL ẩn trong CTE hoặc subquery
    for node in tree.walk():
        if isinstance(node, FORBIDDEN_NODE_TYPES):
            raise SqlValidationError(
                f"Phát hiện thao tác không được phép trong câu SQL ({type(node).__name__}).",
                code="forbidden_operation",
            )

    # 3. Chặn gọi hàm qua schema hệ thống (VD: pg_catalog.row_to_json, pg_catalog.set_config)
    for dot in tree.find_all(exp.Dot):
        if isinstance(dot.this, exp.Identifier) and isinstance(
            dot.expression, (exp.Anonymous, exp.Func)
        ):
            fn_schema = (dot.this.name or "").lower()
            if fn_schema and fn_schema != "public":
                raise SqlValidationError(
                    f"Không được phép gọi hàm thuộc schema '{fn_schema}'.",
                    code="forbidden_schema",
                )

    # 3b. Chặn các hàm nguy hiểm hoặc hàm serialize nguyên dòng (set_config, row_to_json, to_jsonb...)
    for fn in tree.find_all((exp.Anonymous, exp.Func)):
        fn_name = (fn.name if isinstance(fn, exp.Anonymous) else fn.sql_name()).lower()
        if fn_name in FORBIDDEN_FUNCTIONS:
            raise SqlValidationError(
                f"Hàm '{fn_name}' bị cấm sử dụng trong truy vấn phân tích để bảo vệ an toàn dữ liệu và phân quyền cột.",
                code="forbidden_function",
            )

    # 4. Thu thập tên các CTE cục bộ để không nhầm với bảng vật lý
    cte_names: set[str] = set()
    for cte in tree.find_all(exp.CTE):
        alias = cte.alias_or_name
        if alias:
            cte_names.add(alias.lower())

    # 5. Kiểm tra allowlist bảng & schema + thu thập định danh bảng có cột hạn chế quyền
    restricted_tables_for_role: set[str] = {"customers"}
    if role != "manager":
        restricted_tables_for_role.add("products")

    restricted_row_identifiers: set[str] = set()
    referenced_tables: set[str] = set()
    for table in tree.find_all(exp.Table):
        schema_name = (table.db or "").lower()
        table_name = (table.name or "").lower()

        if schema_name and schema_name != "public":
            raise SqlValidationError(
                f"Không được phép truy cập schema '{schema_name}'. Chỉ cho phép schema public.",
                code="forbidden_schema",
            )
        if not table_name:
            continue
        if table_name in cte_names and not schema_name:
            continue
        if table_name not in ALLOWED_TABLE_SET:
            raise SqlValidationError(
                f"Bảng '{table_name}' không nằm trong danh sách 5 bảng nghiệp vụ được phép truy vấn.",
                code="forbidden_table",
            )
        referenced_tables.add(table_name)

        if table_name in restricted_tables_for_role:
            restricted_row_identifiers.add(table_name)
            alias_name = (table.alias or "").lower()
            if alias_name:
                if alias_name in ALL_KNOWN_BUSINESS_COLUMNS:
                    raise SqlValidationError(
                        f"Alias bảng '{alias_name}' trên bảng '{table_name}' không được trùng tên cột nghiệp vụ.",
                        code="ambiguous_restricted_alias",
                    )
                restricted_row_identifiers.add(alias_name)

    if not referenced_tables:
        raise SqlValidationError(
            "Câu SQL phải truy vấn ít nhất một trong 5 bảng nghiệp vụ hợp lệ.",
            code="no_business_table",
        )

    # 6. Kiểm tra cột bị cấm theo PII, theo vai trò (RBAC) và chặn chọn nguyên bản ghi (SELECT p FROM products p)
    role_blocked = FORBIDDEN_COLUMNS_BY_ROLE.get(role, set())
    for col in tree.find_all(exp.Column):
        col_name = (col.name or "").lower()
        col_table = (col.table or "").lower()
        if col_name in FORBIDDEN_COLUMNS_ALL:
            raise SqlValidationError(
                f"Cột '{col_name}' thuộc dữ liệu cá nhân nhạy cảm (PII) và bị cấm truy vấn.",
                code="forbidden_pii_column",
            )
        if col_name in role_blocked:
            raise SqlValidationError(
                f"Vai trò '{role}' không được phép truy vấn cột '{col_name}' (nhóm chỉ tiêu giá vốn / lợi nhuận gộp chỉ dành cho Manager).",
                code="forbidden_role_column",
            )
        if not col_table and col_name in restricted_row_identifiers:
            raise SqlValidationError(
                f"Không được phép truy xuất nguyên bản ghi '{col_name}' trên bảng có cột hạn chế phân quyền. Hãy liệt kê rõ từng cột được phép.",
                code="whole_row_reference_blocked",
            )

    # 7. Chặn SELECT * (trừ COUNT(*)) khi truy vấn customers hoặc products (với analyst)
    for star in tree.find_all(exp.Star):
        if isinstance(star.parent, exp.Count):
            continue
        if "customers" in referenced_tables:
            raise SqlValidationError(
                "Không cho phép dùng SELECT * khi truy vấn bảng customers (tránh lộ cột PII). Hãy liệt kê rõ các cột cần lấy.",
                code="wildcard_blocked",
            )
        if role != "manager" and "products" in referenced_tables:
            raise SqlValidationError(
                "Không cho phép dùng SELECT * trên bảng products với vai trò Analyst (tránh lộ cột unit_cost).",
                code="wildcard_blocked",
            )

    # 8. Áp đặt LIMIT tối đa (row_limit + 1 để executor biết kết quả có bị cắt hay không)
    fetch_cap = row_limit + 1
    existing_limit = tree.args.get("limit")
    should_cap = True
    if existing_limit is not None and isinstance(existing_limit.expression, exp.Literal):
        if existing_limit.expression.is_int:
            requested = int(existing_limit.expression.this)
            if 0 < requested <= row_limit:
                should_cap = False

    if should_cap:
        tree = tree.limit(fetch_cap)

    safe_sql = tree.sql(dialect="postgres")
    return ValidatedSQL(
        sql=safe_sql,
        referenced_tables=sorted(referenced_tables),
        max_rows=row_limit,
    )
