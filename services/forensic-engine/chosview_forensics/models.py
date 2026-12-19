from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class Sample(BaseModel):
    t: str
    viewers: int = Field(ge=0)
    stale: bool = False


class ChatBucket(BaseModel):
    t: str
    bucket_seconds: int = Field(gt=0)
    messages: int = Field(ge=0)
    unique_chatters: int = Field(ge=0)
    repeated_messages: int = Field(ge=0, default=0)
    avg_similarity: float | None = None


class Event(BaseModel):
    t: str
    type: str
    data: dict[str, Any] = Field(default_factory=dict)


class SessionSummary(BaseModel):
    session_id: str
    started_at: str
    duration_minutes: float
    avg_viewers: float
    peak_viewers: float
    median_viewers: float
    rel_volatility: float | None = None
    msgs_per_viewer: float | None = None


class AnalyzeRequest(BaseModel):
    channel_id: str
    platform: Literal["twitch", "kick"]
    session_id: str | None = None
    interval_seconds: int = Field(gt=0, le=3600)
    samples: list[Sample] = Field(max_length=100_000)
    chat: list[ChatBucket] = Field(default_factory=list, max_length=100_000)
    events: list[Event] = Field(default_factory=list, max_length=10_000)
    history: list[SessionSummary] = Field(default_factory=list, max_length=500)
    chat_available: bool = False


EvidenceKind = Literal["observation", "inference", "hypothesis"]
Classification = Literal["insufficient_data", "expected", "mild", "moderate", "significant"]


class Finding(BaseModel):
    detector: str
    kind: EvidenceKind
    window_start: str
    window_end: str
    severity: float
    weight: float
    confidence: float
    title: str
    explanation: str
    alternative_explanations: list[str]
    evidence: dict[str, Any]
    validated: bool


class Factor(BaseModel):
    detector: str
    contribution: float
    validated: bool


class AnalyzeResponse(BaseModel):
    algorithm_version: str
    engine_version: str
    input_hash: str
    score: float | None
    confidence: float
    classification: Classification
    coverage: float
    sample_count: int
    expected_samples: int
    history_sessions: int
    stale_fraction: float
    factors: list[Factor]
    findings: list[Finding]
    legitimate_explanations: list[str]
    limitations: list[str]
    summary_stats: dict[str, float | None]
    baseline: dict[str, float | None] | None
