from dataclasses import dataclass
from io import BytesIO
import re

from pypdf import PdfReader

_HEADING_RE = re.compile(
    r"^(?:#{1,4}\s+.+|\d+(?:\.\d+)*[\.\)]\s+\S.{2,90}|[A-ZÀ-Ỹ0-9][A-ZÀ-Ỹ0-9\s\-–—:&/()]{5,80})$"
)
_TABLE_GAP_RE = re.compile(r"(?<=\S)(?:\t|\s{3,})(?=\S)")


@dataclass(slots=True)
class ExtractedPage:
    text: str
    page_number: int
    headings: tuple[str, ...] = ()


def _normalize_page_layout(raw_text: str) -> tuple[str, tuple[str, ...]]:
    """
    Chuẩn hóa văn bản PDF theo từng dòng:
    - Giữ cấu trúc hàng/cột của bảng biểu bằng ký tự phân tách ` | ` khi phát hiện khoảng trắng cột.
    - Trích xuất danh sách tiêu đề mục (headings) trên trang để gắn ngữ cảnh cho các chunk.
    """
    if not raw_text:
        return "", ()

    cleaned_lines: list[str] = []
    headings: list[str] = []

    for raw_line in raw_text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        stripped = raw_line.strip()
        if not stripped:
            if cleaned_lines and cleaned_lines[-1] != "":
                cleaned_lines.append("")
            continue

        # Bảo toàn các dòng có dạng cột bảng trong PDF (nhiều khoảng trắng liên tiếp hoặc tab)
        if "\t" in stripped or re.search(r"\S\s{3,}\S", stripped):
            normalized_line = _TABLE_GAP_RE.sub(" | ", stripped)
            normalized_line = re.sub(r"\s{2,}", " ", normalized_line)
        else:
            normalized_line = re.sub(r"\s+", " ", stripped)

        cleaned_lines.append(normalized_line)

        if len(normalized_line) <= 100 and "|" not in normalized_line and _HEADING_RE.match(normalized_line):
            headings.append(normalized_line.lstrip("#").strip())

    text = "\n".join(cleaned_lines).strip()
    return text, tuple(dict.fromkeys(headings))


def extract_pdf_pages(file_bytes: bytes) -> list[ExtractedPage]:
    """Trích xuất văn bản PDF từng trang, bảo toàn dòng bảng biểu và page_number cho Citation."""
    reader = PdfReader(BytesIO(file_bytes))
    pages: list[ExtractedPage] = []
    for index, page in enumerate(reader.pages, start=1):
        raw = page.extract_text() or ""
        norm_text, headings = _normalize_page_layout(raw)
        pages.append(
            ExtractedPage(
                text=norm_text,
                page_number=index,
                headings=headings,
            )
        )
    return pages
