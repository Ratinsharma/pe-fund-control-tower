FROM python:3.11-slim

WORKDIR /app

COPY pyproject.toml README.md CLAUDE.md ./
COPY src/ ./src/
COPY skills/ ./skills/

RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir .

ENV LLM_PROVIDER=none \
    CALIPER_WORKSPACE_DIR=/app/workspace

EXPOSE 8000

CMD ["pe-close", "serve", "--host", "0.0.0.0", "--port", "8000"]
