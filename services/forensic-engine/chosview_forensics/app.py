"""FastAPI service. Stateless: the caller sends samples, the engine returns a reproducible analysis."""

from __future__ import annotations

import hmac
import logging
import os
import time

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse

from . import ALGORITHM_VERSION, ENGINE_VERSION, config
from .engine import DETECTORS, analyze
from .models import AnalyzeRequest, AnalyzeResponse

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "info").upper(), format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("chosview.forensics")

MAX_BODY = 25 * 1024 * 1024
TOKEN = os.environ.get("FORENSIC_ENGINE_TOKEN", "")

app = FastAPI(title="ChosView Forensic Engine", version=ENGINE_VERSION, docs_url="/docs", redoc_url=None)


@app.middleware("http")
async def limit_body(request: Request, call_next):
    cl = request.headers.get("content-length")
    if request.method in ("POST", "PUT", "PATCH"):
        # Bodies must declare their size: a chunked body would bypass the limit below.
        if not cl or not cl.isdigit():
            return JSONResponse({"error": "length required"}, status_code=411)
        if int(cl) > MAX_BODY:
            return JSONResponse({"error": "payload too large"}, status_code=413)
    started = time.perf_counter()
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    log.info("%s %s %s %.1fms", request.method, request.url.path, response.status_code, (time.perf_counter() - started) * 1000)
    return response


def require_token(authorization: str | None = Header(default=None)) -> None:
    if not TOKEN:
        return
    expected = f"Bearer {TOKEN}"
    if not authorization or not hmac.compare_digest(authorization.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="unauthorized")


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "engine_version": ENGINE_VERSION, "algorithm_version": ALGORITHM_VERSION}


@app.get("/v1/algorithm", dependencies=[Depends(require_token)])
def algorithm() -> dict:
    return {
        "algorithm_version": ALGORITHM_VERSION,
        "engine_version": ENGINE_VERSION,
        "detectors": [
            {"id": d.__name__, "weight": config.WEIGHTS.get(d.__name__, 0.0), "validated": d.__name__ in config.VALIDATED, "doc": (d.__doc__ or "").strip()}
            for d in DETECTORS
        ],
        "parameters": config.parameters(),
    }


@app.post("/v1/analyze", response_model=AnalyzeResponse, dependencies=[Depends(require_token)])
def analyze_endpoint(req: AnalyzeRequest) -> AnalyzeResponse:
    return analyze(req)
