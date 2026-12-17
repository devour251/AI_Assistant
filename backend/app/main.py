from __future__ import annotations

import asyncio
import os
import signal
import threading
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.agent.orchestrator import AgentOrchestrator
from app.api.health import router as health_router
from app.api.routes_chat import router as chat_router
from app.api.routes_profile import router as profile_router
from app.api.routes_settings import router as settings_router
from app.api.routes_tasks import router as tasks_router
from app.api.routes_voice import router as voice_router
from app.api.ws import router as ws_router
from app.browser.manager import BrowserManager
from app.core.config import Settings, load_settings
from app.core.errors import register_error_handlers
from app.core.logging import configure_logging
from app.db.sqlite_store import SQLiteStore
from app.documents.vault import RestrictedDocumentVault
from app.llm.registry import LLMProviderRegistry
from app.profile.vault import EncryptedProfileVault
from app.tools.builtin import create_default_tool_registry
from app.voice.engine import VoiceEngineRegistry


def _is_pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False


def _start_parent_watchdog(parent_pid: int, stop_event: threading.Event) -> None:
    def watch() -> None:
        while not stop_event.is_set():
            if not _is_pid_alive(parent_pid):
                os.kill(os.getpid(), signal.SIGTERM)
                return
            stop_event.wait(2.0)

    thread = threading.Thread(target=watch, name="parent-watchdog", daemon=True)
    thread.start()


def create_app(
    custom_settings: Settings | None = None,
    custom_registry: LLMProviderRegistry | None = None,
) -> FastAPI:
    settings = custom_settings or load_settings()
    logger = configure_logging()
    store = SQLiteStore(settings.db_path)
    llm_registry = custom_registry or LLMProviderRegistry()
    voice_registry = VoiceEngineRegistry()
    browser_manager = BrowserManager()
    profile_vault = EncryptedProfileVault(settings.db_path.parent)
    document_vault = RestrictedDocumentVault(settings.db_path.parent)
    tool_registry = create_default_tool_registry(browser_manager, profile_vault, document_vault)
    ws_clients: set = set()
    stop_watchdog = threading.Event()

    def broadcast_event(event: dict) -> None:
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        for client in list(ws_clients):
            loop.create_task(client.send_json(event))

    browser_manager.on_status_change(
        lambda status: broadcast_event({"type": "browser.status", "payload": status.to_dict()})
    )

    orchestrator = AgentOrchestrator(
        tool_registry=tool_registry,
        on_broadcast=broadcast_event,
        runtime_mode="windows-tauri",
        browser_manager=browser_manager,
        profile_vault=profile_vault,
        document_vault=document_vault,
    )

    @asynccontextmanager
    async def lifespan(_app_instance: FastAPI):
        logger.info("Starting local assistant backend on %s:%s", settings.host, settings.port)
        if settings.parent_pid:
            _start_parent_watchdog(settings.parent_pid, stop_watchdog)
        yield
        stop_watchdog.set()
        await browser_manager.close_browser()
        logger.info("Shutting down local assistant backend cleanly")

    app = FastAPI(
        title="Universal AI Desktop Assistant Backend",
        version="0.7.0",
        docs_url=None,
        redoc_url=None,
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.store = store
    app.state.llm_registry = llm_registry
    app.state.voice_registry = voice_registry
    app.state.browser_manager = browser_manager
    app.state.profile_vault = profile_vault
    app.state.document_vault = document_vault
    app.state.tool_registry = tool_registry
    app.state.orchestrator = orchestrator
    app.state.ws_clients = ws_clients
    app.state.started_at = time.monotonic()

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.allowed_origins),
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    register_error_handlers(app)
    app.include_router(health_router)
    app.include_router(ws_router)
    app.include_router(chat_router)
    app.include_router(settings_router)
    app.include_router(tasks_router)
    app.include_router(profile_router)
    app.include_router(voice_router)
    return app


app = create_app()
