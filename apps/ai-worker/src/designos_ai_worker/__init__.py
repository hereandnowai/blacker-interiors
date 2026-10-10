"""The only place where DesignOS calls an AI model (ADR-0011, ADR-0012).

Importing this package switches LangSmith tracing off, whatever the environment says: LangSmith is a third-party
service and is forbidden (Rule 4). Tracing goes to our own OpenTelemetry collector through a callback handler.
"""

import os

os.environ["LANGSMITH_TRACING"] = "false"
os.environ["LANGCHAIN_TRACING_V2"] = "false"
for _name in ("LANGSMITH_API_KEY", "LANGCHAIN_API_KEY", "LANGSMITH_ENDPOINT", "LANGCHAIN_ENDPOINT"):
    os.environ.pop(_name, None)
