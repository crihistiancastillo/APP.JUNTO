FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
# Modelo de demanda del PROY (y el de APF3 como referencia) con los scripts que definen sus variables
COPY modelos ./modelos
COPY apf3 ./apf3
COPY proy ./proy
EXPOSE 8000
# Los hostings (Render, Railway…) indican el puerto en PORT.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
