"""
Bộ thực thi SQL chỉ đọc qua tài khoản PostgreSQL `bi_readonly`.
- Chỉ dùng DATABASE_READONLY_URL (role bi_readonly).
- Mở transaction READ ONLY + statement_timeout (mặc định 5s).
- Cưỡng chế cô lập Multi-tenant tại tầng PostgreSQL bằng:
    SELECT set_config('app.current_tenant_id', <user.tenant_id từ JWT>, true)
- Phân loại rõ lỗi DB (mất kết nối, timeout, thiếu quyền, lỗi thực thi) — không trả giả thành công.
"""

from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
import time
from typing import Any
from uuid import UUID

import psycopg
from psycopg import errors as pg_errors

from app.core.config import settings
from app.services.sql_guard import ValidatedSQL


class SqlExecutorError(Exception):
    def __init__(self, message: str, error_type: str):
        self.error_type = error_type
        super().__init__(message)


class DatabaseConfigError(SqlExecutorError):
    def __init__(self, message: str):
        super().__init__(message, error_type="db_config_missing")


class DatabaseConnectionError(SqlExecutorError):
    def __init__(self, message: str):
        super().__init__(message, error_type="db_connection_error")


class QueryTimeoutError(SqlExecutorError):
    def __init__(self, message: str):
        super().__init__(message, error_type="query_timeout")


class QueryPermissionError(SqlExecutorError):
    def __init__(self, message: str):
        super().__init__(message, error_type="db_permission_denied")


class QueryExecutionError(SqlExecutorError):
    def __init__(self, message: str):
        super().__init__(message, error_type="sql_execution_error")


@dataclass(slots=True)
class QueryExecutionResult:
    columns: list[str]
    rows: list[dict[str, Any]]
    row_count: int
    truncated: bool
    execution_ms: int


def _serialize_value(value: Any) -> Any:
    if isinstance(value, Decimal):
        return round(float(value), 2)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, UUID):
        return str(value)
    return value


def execute_readonly_sql(
    validated: ValidatedSQL,
    tenant_id: str,
    timeout_seconds: int | None = None,
) -> QueryExecutionResult:
    """Thực thi câu SQL đã được sql_guard xác thực trong phạm vi tenant_id của user."""
    if not settings.database_readonly_url:
        raise DatabaseConfigError(
            "Chưa cấu hình DATABASE_READONLY_URL (tài khoản bi_readonly) trong backend/.env."
        )

    timeout_sec = timeout_seconds or settings.sql_timeout_seconds
    started = time.perf_counter()

    try:
        conn = psycopg.connect(
            settings.database_readonly_url,
            connect_timeout=5,
            autocommit=False,
        )
    except Exception as exc:
        raise DatabaseConnectionError(
            f"Không thể kết nối cơ sở dữ liệu phân tích (bi_readonly): {exc}"
        ) from exc

    try:
        with conn:
            with conn.cursor() as cur:
                # 1. Cưỡng chế transaction chỉ đọc + giới hạn thời gian chạy
                cur.execute("SET LOCAL TRANSACTION READ ONLY")
                cur.execute(f"SET LOCAL statement_timeout = '{int(timeout_sec)}s'")

                # 2. Gắn tenant_id từ JWT vào session PostgreSQL để RLS tự lọc mọi bảng JOIN
                cur.execute(
                    "SELECT set_config('app.current_tenant_id', %s, true)",
                    (tenant_id,),
                )

                # 3. Thực thi câu SQL đã qua AST allowlist
                cur.execute(validated.sql)
                columns = [desc.name for desc in (cur.description or [])]
                fetched = cur.fetchmany(validated.max_rows + 1)

        truncated = len(fetched) > validated.max_rows
        trimmed = fetched[: validated.max_rows]
        rows = [
            {col: _serialize_value(val) for col, val in zip(columns, rec, strict=True)}
            for rec in trimmed
        ]
        elapsed_ms = int((time.perf_counter() - started) * 1000)

        return QueryExecutionResult(
            columns=columns,
            rows=rows,
            row_count=len(rows),
            truncated=truncated,
            execution_ms=elapsed_ms,
        )
    except pg_errors.QueryCanceled as exc:
        raise QueryTimeoutError(
            f"Truy vấn vượt quá giới hạn thời gian {timeout_sec} giây và đã bị hủy an toàn. "
            "Bạn hãy thu hẹp khoảng thời gian hoặc giảm số nhóm dữ liệu rồi thử lại."
        ) from exc
    except pg_errors.InsufficientPrivilege as exc:
        raise QueryPermissionError(
            f"Tài khoản chỉ đọc bi_readonly từ chối truy vấn do vi phạm quyền bảng/cột: {exc}"
        ) from exc
    except psycopg.OperationalError as exc:
        raise DatabaseConnectionError(
            f"Mất kết nối cơ sở dữ liệu trong khi truy vấn: {exc}"
        ) from exc
    except Exception as exc:
        raise QueryExecutionError(
            f"Lỗi thực thi SQL trên PostgreSQL: {exc}"
        ) from exc
    finally:
        try:
            conn.close()
        except Exception:
            pass


def execute_readonly_batch(
    queries: dict[str, ValidatedSQL],
    tenant_id: str,
    timeout_seconds: int | None = None,
) -> dict[str, QueryExecutionResult]:
    """
    Thực thi nhiều truy vấn đã được sql_guard kiểm duyệt trong cùng 1 transaction READ ONLY
    của tài khoản `bi_readonly` với RLS `app.current_tenant_id`, giúp giảm độ trễ kết nối cho Dashboard.
    """
    if not settings.database_readonly_url:
        raise DatabaseConfigError(
            "Chưa cấu hình DATABASE_READONLY_URL (tài khoản bi_readonly) trong backend/.env."
        )

    timeout_sec = timeout_seconds or max(settings.sql_timeout_seconds, 8)
    try:
        conn = psycopg.connect(
            settings.database_readonly_url,
            connect_timeout=5,
            autocommit=False,
        )
    except Exception as exc:
        raise DatabaseConnectionError(
            f"Không thể kết nối cơ sở dữ liệu phân tích (bi_readonly): {exc}"
        ) from exc

    results: dict[str, QueryExecutionResult] = {}
    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute("SET LOCAL TRANSACTION READ ONLY")
                cur.execute(f"SET LOCAL statement_timeout = '{int(timeout_sec)}s'")
                cur.execute(
                    "SELECT set_config('app.current_tenant_id', %s, true)",
                    (tenant_id,),
                )

                for key, validated in queries.items():
                    q_started = time.perf_counter()
                    cur.execute(validated.sql)
                    columns = [desc.name for desc in (cur.description or [])]
                    fetched = cur.fetchmany(validated.max_rows + 1)
                    truncated = len(fetched) > validated.max_rows
                    trimmed = fetched[: validated.max_rows]
                    rows = [
                        {col: _serialize_value(val) for col, val in zip(columns, rec, strict=True)}
                        for rec in trimmed
                    ]
                    results[key] = QueryExecutionResult(
                        columns=columns,
                        rows=rows,
                        row_count=len(rows),
                        truncated=truncated,
                        execution_ms=int((time.perf_counter() - q_started) * 1000),
                    )
        return results
    except pg_errors.QueryCanceled as exc:
        raise QueryTimeoutError(
            f"Batch truy vấn Dashboard vượt quá giới hạn {timeout_sec} giây và đã bị hủy an toàn."
        ) from exc
    except pg_errors.InsufficientPrivilege as exc:
        raise QueryPermissionError(
            f"Tài khoản chỉ đọc bi_readonly từ chối truy vấn Dashboard do vi phạm quyền: {exc}"
        ) from exc
    except psycopg.OperationalError as exc:
        raise DatabaseConnectionError(
            f"Mất kết nối cơ sở dữ liệu khi tải Dashboard: {exc}"
        ) from exc
    except Exception as exc:
        raise QueryExecutionError(
            f"Lỗi thực thi SQL Dashboard trên PostgreSQL: {exc}"
        ) from exc
    finally:
        try:
            conn.close()
        except Exception:
            pass
