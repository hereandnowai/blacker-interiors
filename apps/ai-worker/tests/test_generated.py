import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from designos_ai_worker.generated.plan_reading import PlanReading, ReadRoom

SCHEMA = Path(__file__).resolve().parents[3] / "packages" / "floorplan" / "schema" / "plan-reading.schema.json"


def test_the_generated_model_takes_what_the_schema_takes():
    reading = PlanReading.model_validate(
        {"rooms": [{"name": "KITCHEN", "type": "kitchen", "width": "8'6\"", "length": "10'0\"", "sure": True}]}
    )
    assert reading.rooms[0] == ReadRoom(name="KITCHEN", type="kitchen", width="8'6\"", length="10'0\"", sure=True)
    assert reading.unit is None
    for bad in (
        {"rooms": []},
        {"rooms": [{"name": "", "type": "kitchen", "sure": True}]},
        {"rooms": [{"name": "GARAGE", "type": "garage", "sure": True}]},
        {"rooms": [{"name": "KITCHEN", "type": "kitchen", "sure": True, "price": "1,00,000"}]},
        {"rooms": [{"name": "KITCHEN", "type": "kitchen", "sure": True}], "unit": "yards"},
        {"rooms": [{"name": "KITCHEN", "type": "kitchen", "sure": True}], "comment": "nice"},
    ):
        with pytest.raises(ValidationError):
            PlanReading.model_validate(bad)


def test_the_model_and_the_schema_name_the_same_kinds_of_room_and_fields():
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    room = schema["$defs"]["ReadRoom"]
    assert set(ReadRoom.model_fields) == set(room["properties"])
    assert list(ReadRoom.model_fields["type"].annotation.__args__) == room["properties"]["type"]["enum"]
    assert {name for name, f in ReadRoom.model_fields.items() if f.is_required()} == set(room["required"])
    assert set(PlanReading.model_fields) == set(schema["properties"])
