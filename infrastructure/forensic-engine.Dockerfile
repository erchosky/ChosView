# syntax=docker/dockerfile:1.7
FROM python:3.13-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /usr/local/bin/uv
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
COPY services/forensic-engine/pyproject.toml services/forensic-engine/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY services/forensic-engine/chosview_forensics ./chosview_forensics
RUN uv sync --frozen --no-dev

FROM python:3.13-slim
RUN useradd --create-home --uid 10001 engine
WORKDIR /app
COPY --from=build --chown=engine:engine /app /app
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1
USER engine
EXPOSE 8000
CMD ["uvicorn", "chosview_forensics.app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "2", "--proxy-headers"]
