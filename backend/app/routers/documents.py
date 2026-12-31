import hashlib
import uuid
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile

from app.core.auth import CurrentUser, get_current_user
from app.core.config import settings
from app.core.supabase import supabase_admin
from app.services.ingestion import process_pdf
from app.services.rag import invalidate_tenant_rag_cache

router = APIRouter(prefix="/api/documents", tags=["Documents (RAG Context)"])


@router.get("")
def list_documents(
    status: Literal["processing", "ready", "failed"] | None = None,
    search: str | None = None,
    user: CurrentUser = Depends(get_current_user),
):
    """Liệt kê tài liệu RAG thuộc tenant; Analyst chỉ thấy tài liệu access_level='all'."""
    query = (
        supabase_admin.table("documents")
        .select("*")
        .eq("tenant_id", user.tenant_id)
        .order("created_at", desc=True)
    )
    if user.role != "manager":
        query = query.eq("access_level", "all")
    if status:
        query = query.eq("status", status)
    if search and search.strip():
        query = query.ilike("file_name", f"%{search.strip()}%")

    res = query.execute()
    items = res.data or []
    return {"items": items, "total": len(items)}


@router.post("/upload", status_code=202)
async def upload_document(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    access_level: Literal["all", "manager_only"] = Form("all"),
    user: CurrentUser = Depends(get_current_user),
):
    """
    Upload tài liệu PDF (chính sách, từ điển KPI, báo cáo) lên Supabase Storage
    và chạy pipeline chunking + OpenAI embedding 1536 chiều ở nền.
    - Manager: được upload 'all' hoặc 'manager_only'.
    - Analyst: chỉ được upload 'all' (chặn 403 nếu gửi 'manager_only').
    """
    if user.role != "manager" and access_level == "manager_only":
        raise HTTPException(
            status_code=403,
            detail="Chỉ Manager mới được tải lên tài liệu mức bảo mật manager_only.",
        )

    original_name = Path(file.filename or "document.pdf").name
    ext = Path(original_name).suffix.lower()
    if ext != ".pdf":
        raise HTTPException(
            status_code=415,
            detail="Kho tài liệu RAG hiện chỉ nhận định dạng .pdf (có lớp text).",
        )

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="File tải lên rỗng.")

    max_bytes = settings.max_upload_size_mb * 1024 * 1024
    if len(content) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File vượt quá giới hạn {settings.max_upload_size_mb} MB.",
        )

    document_id = str(uuid.uuid4())
    # Dùng UUID cho storage_path để tránh lỗi Unicode tiếng Việt trên Supabase Storage
    storage_path = f"{user.tenant_id}/{document_id}/{uuid.uuid4()}{ext}"
    content_type = file.content_type or "application/pdf"

    try:
        supabase_admin.storage.from_(settings.supabase_storage_bucket).upload(
            path=storage_path,
            file=content,
            file_options={
                "content-type": content_type,
                "upsert": "false",
            },
        )
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Lỗi upload lên Supabase Storage: {exc}",
        ) from exc

    doc_payload = {
        "id": document_id,
        "tenant_id": user.tenant_id,
        "uploaded_by": user.id,
        "file_name": original_name,
        "file_type": "pdf",
        "storage_path": storage_path,
        "status": "processing",
        "access_level": access_level,
        "metadata": {
            "file_size": len(content),
            "checksum": hashlib.sha256(content).hexdigest(),
            "status_message": "Đang trích xuất text và tạo vector embedding...",
        },
    }

    insert_res = supabase_admin.table("documents").insert(doc_payload).execute()
    background_tasks.add_task(
        process_pdf, document_id, content, original_name, user.tenant_id
    )
    return insert_res.data[0]


@router.get("/{document_id}/download")
def download_document(
    document_id: str,
    user: CurrentUser = Depends(get_current_user),
):
    """Tạo Signed URL tải file gốc sau khi kiểm tra tenant_id và access_level."""
    res = (
        supabase_admin.table("documents")
        .select("id, storage_path, access_level")
        .eq("id", document_id)
        .eq("tenant_id", user.tenant_id)
        .maybe_single()
        .execute()
    )
    doc = res.data
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu.")

    if user.role != "manager" and doc["access_level"] == "manager_only":
        raise HTTPException(
            status_code=403, detail="Bạn không có quyền truy cập tài liệu này."
        )

    signed = supabase_admin.storage.from_(
        settings.supabase_storage_bucket
    ).create_signed_url(doc["storage_path"], 600)
    url = signed.get("signedURL") or signed.get("signedUrl") or ""
    return {"url": url, "expires_in": 600}


@router.post("/{document_id}/reprocess", status_code=202)
def reprocess_document(
    document_id: str,
    background_tasks: BackgroundTasks,
    user: CurrentUser = Depends(get_current_user),
):
    """Chạy lại tiến trình chia đoạn (chunking) và nhúng vector (embedding) từ file gốc trên Storage."""
    res = (
        supabase_admin.table("documents")
        .select("*")
        .eq("id", document_id)
        .eq("tenant_id", user.tenant_id)
        .maybe_single()
        .execute()
    )
    doc = res.data
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu.")

    if user.role != "manager":
        if doc["access_level"] == "manager_only" or doc["uploaded_by"] != user.id:
            raise HTTPException(
                status_code=403, detail="Bạn không có quyền xử lý lại tài liệu này."
            )

    file_bytes = supabase_admin.storage.from_(
        settings.supabase_storage_bucket
    ).download(doc["storage_path"])

    meta = doc.get("metadata") or {}
    meta["status_message"] = "Đang xử lý lại tài liệu..."
    supabase_admin.table("documents").update(
        {"status": "processing", "metadata": meta}
    ).eq("id", document_id).execute()

    background_tasks.add_task(
        process_pdf, document_id, file_bytes, doc["file_name"], user.tenant_id
    )
    return {"id": document_id, "status": "processing"}


@router.delete("/{document_id}", status_code=204)
def delete_document(
    document_id: str,
    user: CurrentUser = Depends(get_current_user),
):
    """
    - Manager: xóa mọi tài liệu trong tenant.
    - Analyst: chỉ xóa tài liệu do chính mình tải lên (mức 'all').
    Xóa bản ghi `documents` tự động cascade xóa toàn bộ `document_chunks`.
    """
    res = (
        supabase_admin.table("documents")
        .select("id, uploaded_by, access_level, storage_path")
        .eq("id", document_id)
        .eq("tenant_id", user.tenant_id)
        .maybe_single()
        .execute()
    )
    doc = res.data
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu.")

    if user.role != "manager":
        if doc["access_level"] == "manager_only" or doc["uploaded_by"] != user.id:
            raise HTTPException(
                status_code=403,
                detail="Analyst chỉ được xóa tài liệu do chính mình tải lên.",
            )

    try:
        supabase_admin.storage.from_(settings.supabase_storage_bucket).remove(
            [doc["storage_path"]]
        )
    except Exception:
        pass

    supabase_admin.table("documents").delete().eq("id", document_id).eq(
        "tenant_id", user.tenant_id
    ).execute()
    invalidate_tenant_rag_cache(user.tenant_id)
