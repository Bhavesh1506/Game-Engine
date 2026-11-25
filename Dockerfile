FROM python:3.13-slim

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg espeak-ng fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY studio ./studio
COPY scripts ./scripts
ENV STUDIO_DATA=/data
EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn studio.app:app --host 0.0.0.0 --port ${PORT:-8000}"]
