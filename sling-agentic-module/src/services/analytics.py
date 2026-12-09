"""Outcome analytics service -- closes the feedback loop between actions and results.

PURPOSE:
    Analyzes past outcomes (success, failure, pending) from a database to generate
    actionable insights that feed back into scoring, routing, and strategy decisions.
    This is the feedback loop that makes the system learn from its own performance.

ARCHITECTURE:
    The service is stateless and operates on database queries. It provides:
    1. Per-entity success rates (e.g., per-vendor, per-channel, per-category)
    2. Source/channel performance breakdown
    3. Scoring effectiveness correlation (which dimensions predict success)
    4. Optimal weight suggestions based on outcome data
    5. Temporal patterns (timing, velocity, trends)
    6. Smart skip/deprioritize recommendations

CUSTOMIZATION POINTS:
    - _POSITIVE_OUTCOMES / _NEGATIVE_OUTCOMES: Define what constitutes success
      and failure in your domain
    - _SCORING_DIMENSIONS / _DEFAULT_WEIGHTS: Define your scoring dimensions
      and their default weights
    - _fetch_outcome_rows: Replace with your database query logic
    - All public methods: Adapt the aggregation logic for your data model

EXAMPLE DIRECTIONS:
    - Sales CRM: Track lead conversion by source, rep, and industry
    - Content platform: Track engagement by topic, format, and publish time
    - Support system: Track resolution rates by category, agent, and channel
    - Marketing: Track campaign ROI by channel, audience, and creative
"""
from __future__ import annotations

import re
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

import structlog

log = structlog.get_logger()


# ---------------------------------------------------------------------------
# Domain configuration -- CUSTOMIZE these for your use case
# ---------------------------------------------------------------------------

# CUSTOMIZE: Define what constitutes a positive/negative/neutral outcome
# in your domain. Examples:
#   Sales: positive = {"won", "closed"}, negative = {"lost"}, neutral = {"no_response"}
#   Support: positive = {"resolved"}, negative = {"escalated"}, neutral = {"pending"}
_POSITIVE_OUTCOMES: set[str] = {"success", "converted", "accepted"}
_NEGATIVE_OUTCOMES: set[str] = {"failed", "rejected"}
_NEUTRAL_OUTCOMES: set[str] = {"pending", "no_response"}
_ALL_TERMINAL = _POSITIVE_OUTCOMES | _NEGATIVE_OUTCOMES | _NEUTRAL_OUTCOMES

# CUSTOMIZE: Define the dimensions your scoring system uses.
# These are the axes along which you score/rank entities before acting on them.
_SCORING_DIMENSIONS: list[str] = [
    "relevance",
    "quality",
    "timeliness",
    "authority",
    "engagement",
]

# CUSTOMIZE: Default weights for your scoring dimensions (must sum to ~1.0).
# These are the starting point before outcome-based adjustment.
_DEFAULT_WEIGHTS: dict[str, float] = {
    "relevance": 0.30,
    "quality": 0.25,
    "timeliness": 0.15,
    "authority": 0.15,
    "engagement": 0.15,
}

# Minimum data thresholds to avoid noisy small-sample conclusions
_MIN_RECORDS_FOR_INSIGHTS = 3
_MIN_RECORDS_FOR_WEIGHT_ADJUSTMENT = 10
_MIN_RECORDS_FOR_SKIP = 5


# ---------------------------------------------------------------------------
# Data access protocol
# ---------------------------------------------------------------------------

class OutcomeDataProvider:
    """Base class for providing outcome data to the analytics engine.

    CUSTOMIZE: Subclass this and implement the fetch methods using your
    database models and ORM (SQLAlchemy, Django ORM, raw SQL, etc.).

    Each method should return a list of dicts with the expected keys.
    """

    async def fetch_outcome_rows(
        self,
        user_id: uuid.UUID | None = None,
    ) -> list[dict]:
        """Fetch outcome records for analysis.

        Expected dict keys (CUSTOMIZE to match your data model):
            - id: unique identifier
            - outcome: str (must be in _POSITIVE_OUTCOMES, _NEGATIVE_OUTCOMES, or _NEUTRAL_OUTCOMES)
            - entity_name: str (the entity being analyzed, e.g., company, channel, category)
            - entity_id: optional str
            - source_type: str (e.g., channel, category, platform)
            - score: optional float (the relevance/quality score at time of action)
            - created_at: datetime
            - response_date: optional datetime
            - scoring_breakdown: optional dict (per-dimension scores)
            - label: optional str (e.g., title, name for pattern analysis)
        """
        raise NotImplementedError("Subclass must implement fetch_outcome_rows")

    async def fetch_outcome_rows_with_breakdown(
        self,
        user_id: uuid.UUID | None = None,
    ) -> list[dict]:
        """Fetch outcome records with per-dimension scoring breakdown.

        Same as fetch_outcome_rows but must include 'scoring_breakdown' dict
        with per-dimension scores for correlation analysis.
        """
        raise NotImplementedError("Subclass must implement fetch_outcome_rows_with_breakdown")


# ---------------------------------------------------------------------------
# Analytics engine
# ---------------------------------------------------------------------------

class OutcomeAnalytics:
    """Analyzes outcomes to generate feedback for scoring and routing.

    USAGE:
        ```python
        data_provider = MyOutcomeDataProvider(db_session)
        analytics = OutcomeAnalytics(data_provider)
        rates = await analytics.get_entity_success_rates(user_id=user_id)
        weights = await analytics.get_optimal_weights(user_id=user_id)
        ```

    CUSTOMIZE: The data_provider supplies outcome data from your database.
    All analysis methods are domain-agnostic -- they operate on generic
    outcome records and scoring dimensions.
    """

    def __init__(self, data_provider: OutcomeDataProvider):
        self._data = data_provider

    async def get_entity_success_rates(
        self,
        user_id: uuid.UUID | None = None,
    ) -> dict:
        """Per-entity success rates from past outcomes.

        CUSTOMIZE: 'entity' could be a company, vendor, channel, category --
        whatever grouping makes sense for your domain.

        Returns:
            {
                "entities": [
                    {"entity_name": "...", "total": N, "success_rate": 0.X, ...},
                ],
                "overall_success_rate": 0.X,
                "overall_response_rate": 0.X,
                "total_tracked": N,
            }
        """
        rows = await self._data.fetch_outcome_rows(user_id)

        if not rows:
            return {
                "entities": [],
                "overall_success_rate": 0.0,
                "overall_response_rate": 0.0,
                "total_tracked": 0,
            }

        entity_stats: dict[str, dict] = defaultdict(
            lambda: {
                "entity_name": "",
                "entity_id": None,
                "total": 0,
                "positive": 0,
                "negative": 0,
                "neutral": 0,
            }
        )

        for row in rows:
            entity_name = row.get("entity_name", "Unknown")
            stats = entity_stats[entity_name]
            stats["entity_name"] = entity_name
            stats["entity_id"] = row.get("entity_id")
            stats["total"] += 1

            outcome = row.get("outcome", "")
            if outcome in _POSITIVE_OUTCOMES:
                stats["positive"] += 1
            elif outcome in _NEGATIVE_OUTCOMES:
                stats["negative"] += 1
            elif outcome in _NEUTRAL_OUTCOMES:
                stats["neutral"] += 1

        entities = []
        total_positive = 0
        total_responded = 0
        total_all = 0

        for stats in entity_stats.values():
            total = stats["total"]
            positive = stats["positive"]
            responded = positive + stats["negative"]

            stats["success_rate"] = round(positive / total, 3) if total > 0 else 0.0
            stats["response_rate"] = round(responded / total, 3) if total > 0 else 0.0

            entities.append(stats)
            total_positive += positive
            total_responded += responded
            total_all += total

        entities.sort(key=lambda c: c["total"], reverse=True)

        return {
            "entities": entities,
            "overall_success_rate": round(total_positive / total_all, 3) if total_all > 0 else 0.0,
            "overall_response_rate": round(total_responded / total_all, 3) if total_all > 0 else 0.0,
            "total_tracked": total_all,
        }

    async def get_source_performance(
        self,
        user_id: uuid.UUID | None = None,
    ) -> dict:
        """Success rates broken down by source/channel type.

        CUSTOMIZE: 'source_type' could be a channel, platform, category --
        whatever dimension you want to analyze performance across.

        Returns:
            {
                "sources": [
                    {"source_type": "...", "total": N, "success_rate": 0.X, ...},
                ],
                "best_source": "...",
                "worst_source": "...",
            }
        """
        rows = await self._data.fetch_outcome_rows(user_id)

        if not rows:
            return {"sources": [], "best_source": None, "worst_source": None}

        source_stats: dict[str, dict] = defaultdict(
            lambda: {"source_type": "", "total": 0, "positive": 0, "responded": 0, "scores": []}
        )

        for row in rows:
            source = row.get("source_type", "unknown")
            stats = source_stats[source]
            stats["source_type"] = source
            stats["total"] += 1

            outcome = row.get("outcome", "")
            if outcome in _POSITIVE_OUTCOMES:
                stats["positive"] += 1
                stats["responded"] += 1
            elif outcome in _NEGATIVE_OUTCOMES:
                stats["responded"] += 1

            score = row.get("score")
            if score is not None:
                stats["scores"].append(score)

        result = []
        for stats in source_stats.values():
            total = stats["total"]
            entry = {
                "source_type": stats["source_type"],
                "total": total,
                "success_rate": round(stats["positive"] / total, 3) if total > 0 else 0.0,
                "response_rate": round(stats["responded"] / total, 3) if total > 0 else 0.0,
                "avg_score": (
                    round(sum(stats["scores"]) / len(stats["scores"]), 3)
                    if stats["scores"]
                    else None
                ),
            }
            result.append(entry)

        result.sort(key=lambda a: a["success_rate"], reverse=True)

        qualified = [a for a in result if a["total"] >= _MIN_RECORDS_FOR_INSIGHTS]
        best = qualified[0]["source_type"] if qualified else None
        worst = qualified[-1]["source_type"] if qualified else None

        return {"sources": result, "best_source": best, "worst_source": worst}

    async def get_scoring_effectiveness(
        self,
        user_id: uuid.UUID | None = None,
    ) -> dict:
        """Correlates scores with actual outcomes to measure scoring quality.

        Returns score band analysis and per-dimension correlation data
        that can be used to adjust scoring weights.
        """
        rows = await self._data.fetch_outcome_rows_with_breakdown(user_id)

        if not rows:
            return {
                "score_bands": [],
                "dimension_correlations": {},
                "insight": "Not enough outcome data yet.",
            }

        bands = [
            {"range": "0.8-1.0", "min": 0.8, "max": 1.01, "label": "High", "total": 0, "positive": 0},
            {"range": "0.6-0.8", "min": 0.6, "max": 0.8, "label": "Medium", "total": 0, "positive": 0},
            {"range": "0.4-0.6", "min": 0.4, "max": 0.6, "label": "Low", "total": 0, "positive": 0},
            {"range": "0.0-0.4", "min": 0.0, "max": 0.4, "label": "Very Low", "total": 0, "positive": 0},
        ]

        dim_positive: dict[str, list[float]] = defaultdict(list)
        dim_negative: dict[str, list[float]] = defaultdict(list)

        for row in rows:
            score = row.get("score")
            outcome = row.get("outcome", "")
            breakdown = row.get("scoring_breakdown", {})
            is_positive = outcome in _POSITIVE_OUTCOMES

            if score is not None:
                for band in bands:
                    if band["min"] <= score < band["max"]:
                        band["total"] += 1
                        if is_positive:
                            band["positive"] += 1
                        break

            if breakdown and isinstance(breakdown, dict):
                for dim_name in _SCORING_DIMENSIONS:
                    dim_score = breakdown.get(dim_name)
                    if dim_score is not None:
                        if is_positive:
                            dim_positive[dim_name].append(dim_score)
                        elif outcome in _NEGATIVE_OUTCOMES:
                            dim_negative[dim_name].append(dim_score)

        score_bands = []
        for band in bands:
            score_bands.append({
                "range": band["range"],
                "label": band["label"],
                "total": band["total"],
                "success_rate": (
                    round(band["positive"] / band["total"], 3) if band["total"] > 0 else 0.0
                ),
            })

        dim_correlations = {}
        for dim_name in _SCORING_DIMENSIONS:
            pos_scores = dim_positive.get(dim_name, [])
            neg_scores = dim_negative.get(dim_name, [])
            pos_avg = round(sum(pos_scores) / len(pos_scores), 3) if pos_scores else None
            neg_avg = round(sum(neg_scores) / len(neg_scores), 3) if neg_scores else None
            lift = round(pos_avg / neg_avg, 2) if pos_avg and neg_avg and neg_avg > 0 else None

            dim_correlations[dim_name] = {
                "positive_avg": pos_avg,
                "negative_avg": neg_avg,
                "lift": lift,
                "positive_count": len(pos_scores),
                "negative_count": len(neg_scores),
            }

        insight = self._generate_effectiveness_insight(score_bands, dim_correlations)

        return {
            "score_bands": score_bands,
            "dimension_correlations": dim_correlations,
            "insight": insight,
        }

    async def get_optimal_weights(
        self,
        user_id: uuid.UUID | None = None,
    ) -> dict:
        """Suggests adjusted scoring weights based on outcome correlations.

        Algorithm:
        1. For each scoring dimension, calculate the lift (positive_avg / negative_avg)
        2. Dimensions with higher lift are better predictors -> increase weight
        3. Normalize to sum to 1.0
        4. Blend with defaults (50/50) to prevent extreme swings

        Returns:
            {
                "current_weights": {...},
                "suggested_weights": {...},
                "adjustments": {...},
                "confidence": "low" | "medium" | "high",
                "sample_size": N,
                "rationale": "...",
            }
        """
        effectiveness = await self.get_scoring_effectiveness(user_id)
        dim_corrs = effectiveness.get("dimension_correlations", {})
        total_rows = sum(b["total"] for b in effectiveness.get("score_bands", []))

        if total_rows < _MIN_RECORDS_FOR_WEIGHT_ADJUSTMENT:
            return {
                "current_weights": _DEFAULT_WEIGHTS,
                "suggested_weights": _DEFAULT_WEIGHTS,
                "adjustments": {k: 0.0 for k in _DEFAULT_WEIGHTS},
                "confidence": "low",
                "sample_size": total_rows,
                "rationale": (
                    f"Only {total_rows} outcomes tracked. "
                    f"Need at least {_MIN_RECORDS_FOR_WEIGHT_ADJUSTMENT} for weight adjustments."
                ),
            }

        lifts: dict[str, float] = {}
        for dim_name, corr in dim_corrs.items():
            lift = corr.get("lift")
            lifts[dim_name] = lift if lift is not None and lift > 0 else 1.0

        total_lift = sum(lifts.values())
        lift_weights = (
            {k: v / total_lift for k, v in lifts.items()} if total_lift > 0 else _DEFAULT_WEIGHTS
        )

        data_blend = min(0.5, total_rows / 100)
        suggested = {}
        for dim_name in _DEFAULT_WEIGHTS:
            default_w = _DEFAULT_WEIGHTS[dim_name]
            data_w = lift_weights.get(dim_name, default_w)
            suggested[dim_name] = round(default_w * (1 - data_blend) + data_w * data_blend, 4)

        suggested_total = sum(suggested.values())
        if suggested_total > 0:
            suggested = {k: round(v / suggested_total, 4) for k, v in suggested.items()}

        adjustments = {k: round(suggested[k] - _DEFAULT_WEIGHTS[k], 4) for k in _DEFAULT_WEIGHTS}

        if total_rows >= 50:
            confidence = "high"
        elif total_rows >= 20:
            confidence = "medium"
        else:
            confidence = "low"

        sorted_dims = sorted(lifts.items(), key=lambda x: x[1], reverse=True)
        top_predictors = [f"{d[0]} (lift={d[1]:.2f})" for d in sorted_dims[:3] if d[1] > 1.0]
        rationale = (
            f"Based on {total_rows} outcomes. "
            + (
                f"Strongest predictors: {', '.join(top_predictors)}."
                if top_predictors
                else "No dimension shows strong predictive power yet."
            )
        )

        return {
            "current_weights": _DEFAULT_WEIGHTS,
            "suggested_weights": suggested,
            "adjustments": adjustments,
            "confidence": confidence,
            "sample_size": total_rows,
            "rationale": rationale,
        }

    async def get_temporal_insights(
        self,
        user_id: uuid.UUID | None = None,
    ) -> dict:
        """Time-based patterns: best day/time to act, response time distribution.

        CUSTOMIZE: Adapt the temporal analysis to your domain's rhythm.
        For example, B2B may care about business hours; e-commerce about
        seasonal patterns; content about publish timing.

        Returns:
            {
                "day_of_week_stats": [...],
                "avg_response_days": float,
                "neutral_rate": float,
                "best_day": str | None,
            }
        """
        rows = await self._data.fetch_outcome_rows(user_id)

        if not rows:
            return {
                "day_of_week_stats": [],
                "avg_response_days": None,
                "neutral_rate": 0.0,
                "best_day": None,
            }

        day_stats: dict[int, dict] = {i: {"total": 0, "positive": 0} for i in range(7)}
        day_names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

        response_days: list[float] = []
        total_submitted = 0
        total_neutral = 0
        now = datetime.now(timezone.utc)

        for row in rows:
            created = row.get("created_at")
            if created is None:
                continue
            if created.tzinfo is None:
                created = created.replace(tzinfo=timezone.utc)

            weekday = created.weekday()
            day_stats[weekday]["total"] += 1
            total_submitted += 1

            outcome = row.get("outcome", "")
            response_date = row.get("response_date")

            if outcome in _POSITIVE_OUTCOMES:
                day_stats[weekday]["positive"] += 1

            if response_date is not None:
                if response_date.tzinfo is None:
                    response_date = response_date.replace(tzinfo=timezone.utc)
                delta = (response_date - created).total_seconds() / 86400
                if delta >= 0:
                    response_days.append(delta)
            elif outcome in _NEUTRAL_OUTCOMES or (outcome == "" and (now - created).days > 14):
                total_neutral += 1

        dow_results = []
        for i in range(7):
            stats = day_stats[i]
            dow_results.append({
                "day": day_names[i],
                "total": stats["total"],
                "success_rate": (
                    round(stats["positive"] / stats["total"], 3)
                    if stats["total"] > 0
                    else 0.0
                ),
            })

        best_day = None
        best_rate = -1.0
        for entry in dow_results:
            if entry["total"] >= _MIN_RECORDS_FOR_INSIGHTS and entry["success_rate"] > best_rate:
                best_rate = entry["success_rate"]
                best_day = entry["day"]

        avg_response = round(sum(response_days) / len(response_days), 1) if response_days else None

        return {
            "day_of_week_stats": dow_results,
            "avg_response_days": avg_response,
            "neutral_rate": round(total_neutral / total_submitted, 3) if total_submitted > 0 else 0.0,
            "best_day": best_day,
        }

    async def get_skip_recommendations(
        self,
        user_id: uuid.UUID | None = None,
    ) -> dict:
        """Smart skip/deprioritize recommendations based on outcome patterns.

        Identifies entities, sources, and patterns with consistently poor
        performance so the system can avoid wasting resources.

        CUSTOMIZE: Adjust thresholds and pattern matching for your domain.
        """
        rows = await self._data.fetch_outcome_rows(user_id)

        if not rows:
            return {
                "skip_entities": [],
                "flag_sources": [],
                "deprioritize_patterns": [],
                "total_recommendations": 0,
            }

        entity_outcomes: dict[str, dict] = defaultdict(
            lambda: {"total": 0, "responded": 0, "positive": 0}
        )
        source_outcomes: dict[str, dict] = defaultdict(
            lambda: {"total": 0, "positive": 0}
        )
        label_outcomes: dict[str, dict] = defaultdict(
            lambda: {"total": 0, "positive": 0}
        )

        for row in rows:
            entity = row.get("entity_name", "Unknown")
            source = row.get("source_type", "unknown")
            label = row.get("label", "Unknown")
            outcome = row.get("outcome", "")

            entity_outcomes[entity]["total"] += 1
            source_outcomes[source]["total"] += 1
            label_outcomes[label]["total"] += 1

            if outcome in _POSITIVE_OUTCOMES:
                entity_outcomes[entity]["positive"] += 1
                entity_outcomes[entity]["responded"] += 1
                source_outcomes[source]["positive"] += 1
                label_outcomes[label]["positive"] += 1
            elif outcome in _NEGATIVE_OUTCOMES:
                entity_outcomes[entity]["responded"] += 1

        skip_entities = []
        for entity, stats in entity_outcomes.items():
            if stats["total"] >= _MIN_RECORDS_FOR_SKIP and stats["responded"] == 0:
                skip_entities.append({
                    "entity_name": entity,
                    "reason": f"0/{stats['total']} responses",
                    "total": stats["total"],
                })

        flag_sources = []
        for source, stats in source_outcomes.items():
            if stats["total"] >= _MIN_RECORDS_FOR_SKIP:
                rate = stats["positive"] / stats["total"]
                if rate < 0.05:
                    flag_sources.append({
                        "source_type": source,
                        "success_rate": round(rate, 3),
                        "total": stats["total"],
                    })

        deprioritize = []
        for label, stats in label_outcomes.items():
            if stats["total"] >= _MIN_RECORDS_FOR_INSIGHTS and stats["positive"] == 0:
                deprioritize.append({
                    "pattern": label,
                    "reason": f"0/{stats['total']} successes",
                    "total": stats["total"],
                })

        total_recs = len(skip_entities) + len(flag_sources) + len(deprioritize)

        return {
            "skip_entities": sorted(skip_entities, key=lambda c: c["total"], reverse=True),
            "flag_sources": sorted(flag_sources, key=lambda a: a["success_rate"]),
            "deprioritize_patterns": sorted(deprioritize, key=lambda t: t["total"], reverse=True),
            "total_recommendations": total_recs,
        }

    async def get_full_analytics(
        self,
        user_id: uuid.UUID | None = None,
    ) -> dict:
        """Comprehensive analytics combining all insight types."""
        entity_rates = await self.get_entity_success_rates(user_id)
        source_perf = await self.get_source_performance(user_id)
        effectiveness = await self.get_scoring_effectiveness(user_id)
        optimal_weights = await self.get_optimal_weights(user_id)
        temporal = await self.get_temporal_insights(user_id)
        skip_recs = await self.get_skip_recommendations(user_id)

        return {
            "entity_success_rates": entity_rates,
            "source_performance": source_perf,
            "scoring_effectiveness": effectiveness,
            "optimal_weights": optimal_weights,
            "temporal_insights": temporal,
            "skip_recommendations": skip_recs,
        }

    @staticmethod
    def _generate_effectiveness_insight(
        score_bands: list[dict],
        dim_correlations: dict,
    ) -> str:
        """Generate a human-readable insight from scoring effectiveness data."""
        high_bands = [b for b in score_bands if b["total"] >= _MIN_RECORDS_FOR_INSIGHTS]
        if not high_bands:
            return "Not enough outcome data to generate insights yet."

        best = max(high_bands, key=lambda b: b["success_rate"])
        worst = min(high_bands, key=lambda b: b["success_rate"])

        if best["success_rate"] > 0 and worst["success_rate"] > 0:
            multiplier = round(best["success_rate"] / worst["success_rate"], 1)
            return (
                f"Records scored {best['range']} had {multiplier}x higher success rate "
                f"({best['success_rate']:.0%}) compared to {worst['range']} ({worst['success_rate']:.0%})."
            )
        elif best["success_rate"] > 0:
            return (
                f"Records scored {best['range']} had a {best['success_rate']:.0%} success rate. "
                f"Lower-scored records show no positive outcomes yet."
            )
        else:
            return "No positive outcomes recorded yet. Keep tracking to unlock insights."
