# GENERATED from packages/floorplan/schema/plan-reading.schema.json by packages/floorplan/scripts/generate.mjs.
# Do not edit: change the schema and run `pnpm --filter @designos/floorplan run generate`.
from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

__all__ = ["PlanReading", "ReadRoom"]
# Not every schema uses every one of these.
_ = (Annotated, Literal, Field, StringConstraints)


class ReadRoom(BaseModel):
    """One room as it is lettered on the drawing."""

    model_config = ConfigDict(extra="forbid")

    # The room's name as written.
    name: Annotated[str, StringConstraints(min_length=1, max_length=60)]
    # The kind of room.
    type: Literal["living", "dining", "kitchen", "bedroom", "master_bedroom", "toilet", "balcony", "utility", "pooja", "study", "foyer", "passage", "ots", "other"]
    # The first of the room's two sizes, exactly as written on the drawing, with its unit marks.
    width: Annotated[str, StringConstraints(min_length=1, max_length=30)] | None = None
    # The second of the room's two sizes, exactly as written on the drawing.
    length: Annotated[str, StringConstraints(min_length=1, max_length=30)] | None = None
    # False when the name or a size was hard to read, or was worked out rather than read.
    sure: bool


class PlanReading(BaseModel):
    """What was read from a floor plan's picture: its rooms, as the drawing names and sizes them. A person checks it before it becomes a plan."""

    model_config = ConfigDict(extra="forbid")

    rooms: Annotated[list[ReadRoom], Field(min_length=1, max_length=60)]
    # The unit the drawing's sizes are written in, when the drawing says or shows it.
    unit: Literal["ft", "m", "cm", "mm", "unknown"] | None = None
