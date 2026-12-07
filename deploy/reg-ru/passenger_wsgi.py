import json
import re
import sqlite3
import sys
import tomllib
from pathlib import Path
from urllib.parse import urlsplit
from wsgiref.util import FileWrapper
from mimetypes import guess_type


PRIVATE_DIR = Path.home() / ".bo-bo-hosted"
PUBLIC_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(PRIVATE_DIR))

import booking_server


booking_server.DATA_DIR = PRIVATE_DIR / "data"


def settings():
    with (PRIVATE_DIR / "config.toml").open("rb") as file:
        config = tomllib.load(file)
    origin = config["origin"]
    token = config["telegram_bot_token"]
    chat_id = config["telegram_chat_id"]
    if not isinstance(origin, str) or not re.fullmatch(r"https://[a-z0-9.-]+", origin):
        raise ValueError("Invalid origin")
    if not isinstance(token, str) or not re.fullmatch(r"[0-9]+:[A-Za-z0-9_-]+", token):
        raise ValueError("Invalid Telegram token")
    if type(chat_id) is not int or not 0 < abs(chat_id) < 2**52:
        raise ValueError("Invalid Telegram chat ID")
    return origin, token, chat_id


def reply(start_response, status, **payload):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    start_response(status, [
        ("Content-Type", "application/json; charset=utf-8"),
        ("Content-Length", str(len(body))),
        ("Cache-Control", "no-store"),
    ])
    return [body]


def serve_static(environ, start_response, path):
    if path == "/":
        path = "/index.html"
    target = (PUBLIC_DIR / path.lstrip("/")).resolve()
    assets = PUBLIC_DIR / "assets"
    if path in {"/index.html", "/script.js", "/style.css"}:
        allowed = target.parent == PUBLIC_DIR
    else:
        allowed = path.startswith("/assets/") and assets in target.parents
    if not allowed or not target.is_file():
        return reply(start_response, "404 Not Found", error="Страница не найдена.")

    content_type = guess_type(target.name)[0] or "application/octet-stream"
    headers = [
        ("Content-Type", content_type),
        ("Content-Length", str(target.stat().st_size)),
        ("X-Content-Type-Options", "nosniff"),
    ]
    start_response("200 OK", headers)
    if environ["REQUEST_METHOD"] == "HEAD":
        return []
    return environ.get("wsgi.file_wrapper", FileWrapper)(target.open("rb"))


def application(environ, start_response):
    path = environ.get("PATH_INFO", "")
    method = environ["REQUEST_METHOD"]
    if path not in {"/api/bookings", "/api/bookings/status"}:
        if method in {"GET", "HEAD"}:
            return serve_static(environ, start_response, path)
        return reply(start_response, "404 Not Found", error="Адрес формы не найден.")

    try:
        origin, _, chat_id = settings()
    except (OSError, ValueError, KeyError):
        return reply(start_response, "503 Service Unavailable", bookingAvailable=False,
                     error="Онлайн-бронирование временно недоступно.")

    host = environ.get("HTTP_HOST", "").lower()
    expected_host = urlsplit(origin).netloc
    if host not in {expected_host, f"{expected_host}:443"}:
        return reply(start_response, "403 Forbidden", error="Откройте форму с адреса сайта.")

    if path == "/api/bookings/status" and method == "GET":
        return reply(start_response, "200 OK", bookingAvailable=True)
    if path != "/api/bookings" or method != "POST":
        return reply(start_response, "405 Method Not Allowed", error="Метод не поддерживается.")
    if environ.get("HTTP_ORIGIN") != origin:
        return reply(start_response, "403 Forbidden", error="Откройте форму с адреса сайта.")
    if environ.get("CONTENT_TYPE", "").split(";", 1)[0].strip().lower() != "application/json":
        return reply(start_response, "415 Unsupported Media Type", error="Ожидался JSON.")

    try:
        length = int(environ.get("CONTENT_LENGTH") or "0")
        if not 0 < length <= 4096:
            raise ValueError
        data = json.loads(environ["wsgi.input"].read(length))
    except (ValueError, RecursionError):
        return reply(start_response, "400 Bad Request", error="Не удалось прочитать данные формы.")

    try:
        booking = booking_server.validate(data)
        booking_server.initialize()
        booking_id, created = booking_server.save_booking(*booking, telegram_chat_id=chat_id)
    except ValueError as error:
        return reply(start_response, "400 Bad Request", error=str(error))
    except (OSError, sqlite3.Error):
        return reply(start_response, "503 Service Unavailable",
                     error="Не удалось сохранить заявку. Попробуйте ещё раз.")
    return reply(start_response, "201 Created" if created else "200 OK", id=booking_id)


if __name__ == "__main__":
    _, token, chat_id = settings()
    booking_server.initialize()
    for _ in range(10):
        if not booking_server.deliver_next_notification(token, chat_id):
            break
