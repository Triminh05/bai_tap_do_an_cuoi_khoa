from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.routers import auth, chat, dashboard, data_catalog, documents, reports, saved_queries

app = FastAPI(
    title="Business AI Assistant API",
    version="0.5.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_url],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

app.include_router(auth.router)
app.include_router(documents.router)
app.include_router(data_catalog.router)
app.include_router(chat.router)
app.include_router(dashboard.router)
app.include_router(reports.router)
app.include_router(saved_queries.router)


@app.get("/health")
def health_check():
    return {"status": "ok", "service": "biz-ai-assistant-backend"}
