# Internal passport OCR. Paddle weights stay in the mounted PASSPORT_PADDLE_HOME, not in this image.
FROM python:3.12.10-slim-bookworm

RUN apt-get update \
  && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt requirements-api.txt ./
RUN python -m venv /app/.venv \
  && /app/.venv/bin/pip install --upgrade pip \
  && /app/.venv/bin/pip install --no-cache-dir -r requirements.txt -r requirements-api.txt

COPY data ./data
COPY docs ./docs
COPY scripts ./scripts
COPY services ./services

ENV PASSPORT_PADDLE_HOME=/app/.paddle-home \
    PYTHONUNBUFFERED=1

EXPOSE 8010
CMD ["/app/.venv/bin/python", "-m", "uvicorn", "services.passport_number_api.main:app", "--host", "0.0.0.0", "--port", "8010"]
