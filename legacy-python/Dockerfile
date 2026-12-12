FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY finder.py app.py keywords.txt ./
COPY static ./static
ENV DATA_DIR=/app/data OUT_DIR=/app/output PYTHONUNBUFFERED=1
EXPOSE 8000
# Mặc định chạy giao diện web. Muốn dùng dòng lệnh: docker compose run --rm cli ...
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
