import base64
import html
import json
import mimetypes
import os
import re
import sqlite3
import sys
import threading
import time
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
DATA_DIR = BASE_DIR / "data"
MEDIA_DIR = DATA_DIR / "media"
DB_PATH = DATA_DIR / "typtation_local.db"

DATA_DIR.mkdir(parents=True, exist_ok=True)
MEDIA_DIR.mkdir(parents=True, exist_ok=True)

PORT = int(os.environ.get("TYPEAPP_PORT", "8765"))
AUTO_SHUTDOWN = (
    os.environ.get("TYPEAPP_AUTO_SHUTDOWN", "0") == "1"
    or "--auto-shutdown" in sys.argv
)

_CLIENT_LOCK = threading.Lock()
_ACTIVE_CLIENTS: dict[str, float] = {}
_CLIENT_SEEN = False
_LAST_CLOSE_AT: float | None = None
_SERVER_STARTED_AT = time.monotonic()


# ---------------------------------------------------------------------------
# Database Setup & Seed Data
# ---------------------------------------------------------------------------

def get_db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db() -> None:
    conn = get_db()
    cur = conn.cursor()
    cur.executescript(
        """
        CREATE TABLE IF NOT EXISTS videos (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            source_type TEXT NOT NULL DEFAULT 'youtube',
            youtube_id TEXT,
            media_path TEXT,
            thumbnail_url TEXT,
            author TEXT DEFAULT 'Typtation Local',
            level TEXT NOT NULL DEFAULT 'Intermediate',
            category TEXT NOT NULL DEFAULT 'Education',
            duration INTEGER DEFAULT 0,
            views INTEGER DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS subtitles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            video_id TEXT NOT NULL,
            idx INTEGER NOT NULL,
            start_ms INTEGER NOT NULL,
            end_ms INTEGER NOT NULL,
            text TEXT NOT NULL,
            translation_pt TEXT DEFAULT '',
            FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_subtitles_video ON subtitles(video_id, idx);

        CREATE TABLE IF NOT EXISTS progress (
            video_id TEXT NOT NULL,
            subtitle_idx INTEGER NOT NULL,
            completed INTEGER NOT NULL DEFAULT 1,
            mistakes INTEGER NOT NULL DEFAULT 0,
            mode TEXT NOT NULL DEFAULT 'common',
            updated_at TEXT NOT NULL,
            PRIMARY KEY (video_id, subtitle_idx),
            FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS notebook_entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            video_id TEXT NOT NULL,
            subtitle_idx INTEGER NOT NULL,
            user_text TEXT NOT NULL DEFAULT '',
            has_errors INTEGER NOT NULL DEFAULT 0,
            highlights_json TEXT NOT NULL DEFAULT '[]',
            note TEXT NOT NULL DEFAULT '',
            replays INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            UNIQUE (video_id, subtitle_idx),
            FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS wordbook (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            word TEXT NOT NULL UNIQUE,
            translation TEXT NOT NULL DEFAULT '',
            context_sentence TEXT NOT NULL DEFAULT '',
            video_id TEXT,
            mastery INTEGER NOT NULL DEFAULT 0,
            next_review_at TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS daily_stats (
            date_str TEXT PRIMARY KEY,
            sentences INTEGER NOT NULL DEFAULT 0,
            words_caught INTEGER NOT NULL DEFAULT 0,
            no_mistakes INTEGER NOT NULL DEFAULT 0
        );
        """
    )
    conn.commit()
    # Safe migration for existing DBs: ensure replays column exists
    cols = [r["name"] for r in conn.execute("PRAGMA table_info(notebook_entries)").fetchall()]
    if "replays" not in cols:
        conn.execute("ALTER TABLE notebook_entries ADD COLUMN replays INTEGER NOT NULL DEFAULT 0")
        conn.commit()
    seed_initial_videos(conn)
    conn.close()


SEED_VIDEOS = [
    # --- Friends & Sitcoms ---
    {
        "id": "yt-221F55VPp2M",
        "title": "Friends: Joey's Bad Birthday Gift (Season 4 Clip)",
        "source_type": "youtube",
        "youtube_id": "221F55VPp2M",
        "thumbnail_url": "https://i.ytimg.com/vi/221F55VPp2M/hqdefault.jpg",
        "author": "TBS · Friends",
        "level": "Intermediate",
        "category": "Sitcoms & Friends",
        "duration": 143,
    },
    {
        "id": "yt-ky3KiiUK_D0",
        "title": "Friends: The Friends Pretend To Like Rachel's English Trifle",
        "source_type": "youtube",
        "youtube_id": "ky3KiiUK_D0",
        "thumbnail_url": "https://i.ytimg.com/vi/ky3KiiUK_D0/hqdefault.jpg",
        "author": "TBS · Friends",
        "level": "Intermediate",
        "category": "Sitcoms & Friends",
        "duration": 295,
    },
    {
        "id": "yt-XbywiblA1eQ",
        "title": "Friends: Rachel Works On Her Gossiping Problem (Season 5)",
        "source_type": "youtube",
        "youtube_id": "XbywiblA1eQ",
        "thumbnail_url": "https://i.ytimg.com/vi/XbywiblA1eQ/hqdefault.jpg",
        "author": "TBS · Friends",
        "level": "Intermediate",
        "category": "Sitcoms & Friends",
        "duration": 278,
    },
    # --- Animação & Filmes (Disney / Pixar) ---
    {
        "id": "yt-6I-3oTvM-1o",
        "title": "Disney•Pixar's Inside Out — Disgust & Anger Scene",
        "source_type": "youtube",
        "youtube_id": "6I-3oTvM-1o",
        "thumbnail_url": "https://i.ytimg.com/vi/6I-3oTvM-1o/hqdefault.jpg",
        "author": "Disney • Pixar",
        "level": "Beginner",
        "category": "Animação & Filmes",
        "duration": 60,
    },
    {
        "id": "yt-qVqmJD2A3sY",
        "title": "Monsters University — Library Task (Pixar Clip)",
        "source_type": "youtube",
        "youtube_id": "qVqmJD2A3sY",
        "thumbnail_url": "https://i.ytimg.com/vi/qVqmJD2A3sY/hqdefault.jpg",
        "author": "Disney • Pixar",
        "level": "Beginner",
        "category": "Animação & Filmes",
        "duration": 130,
    },
    {
        "id": "yt-6F8k_cJ3JPA",
        "title": "Adventures Through Toy Story (Pixar Special)",
        "source_type": "youtube",
        "youtube_id": "6F8k_cJ3JPA",
        "thumbnail_url": "https://i.ytimg.com/vi/6F8k_cJ3JPA/hqdefault.jpg",
        "author": "Disney Kids · Pixar",
        "level": "Beginner",
        "category": "Animação & Filmes",
        "duration": 604,
    },
    # --- BBC Learning English (Real Easy English) ---
    {
        "id": "yt-v8EZmbQTy8k",
        "title": "How organised are you? | Real Easy English",
        "source_type": "youtube",
        "youtube_id": "v8EZmbQTy8k",
        "thumbnail_url": "https://i.ytimg.com/vi/v8EZmbQTy8k/hqdefault.jpg",
        "author": "BBC Learning English",
        "level": "Beginner",
        "category": "BBC & Aulas",
        "duration": 400,
    },
    {
        "id": "yt-I4G9TjlbdtM",
        "title": "Films at home or at the cinema — which is better?",
        "source_type": "youtube",
        "youtube_id": "I4G9TjlbdtM",
        "thumbnail_url": "https://i.ytimg.com/vi/I4G9TjlbdtM/hqdefault.jpg",
        "author": "BBC Learning English",
        "level": "Beginner",
        "category": "BBC & Aulas",
        "duration": 400,
    },
    {
        "id": "yt-P3jsDVjil2o",
        "title": "Our favourite sweet foods | Real Easy English",
        "source_type": "youtube",
        "youtube_id": "P3jsDVjil2o",
        "thumbnail_url": "https://i.ytimg.com/vi/P3jsDVjil2o/hqdefault.jpg",
        "author": "BBC Learning English",
        "level": "Beginner",
        "category": "BBC & Aulas",
        "duration": 396,
    },
    # --- Daily Conversation & Travel ---
    {
        "id": "yt-9nq9ocivltk",
        "title": "Ordering at a Coffee Shop — English Conversation",
        "source_type": "youtube",
        "youtube_id": "9nq9ocivltk",
        "thumbnail_url": "https://i.ytimg.com/vi/9nq9ocivltk/hqdefault.jpg",
        "author": "English Together",
        "level": "Beginner",
        "category": "Daily Conversation",
        "duration": 112,
    },
    {
        "id": "yt-2VeQTuSSiI0",
        "title": "English Conversation at a Café | Useful Phrases",
        "source_type": "youtube",
        "youtube_id": "2VeQTuSSiI0",
        "thumbnail_url": "https://i.ytimg.com/vi/2VeQTuSSiI0/hqdefault.jpg",
        "author": "English Panda",
        "level": "Beginner",
        "category": "Travel",
        "duration": 247,
    },
    # --- TED / Education / Business / Entertainment ---
    {
        "id": "yt-px9CzSZsa0Y",
        "title": "The Mindset of a Champion",
        "source_type": "youtube",
        "youtube_id": "px9CzSZsa0Y",
        "thumbnail_url": "https://i.ytimg.com/vi/px9CzSZsa0Y/hqdefault.jpg",
        "author": "TEDxYouth · Carson Byblow",
        "level": "Beginner",
        "category": "Daily Conversation",
        "duration": 409,
    },
    {
        "id": "yt-H14bBuluwB8",
        "title": "Grit: The Power of Passion and Perseverance",
        "source_type": "youtube",
        "youtube_id": "H14bBuluwB8",
        "thumbnail_url": "https://i.ytimg.com/vi/H14bBuluwB8/hqdefault.jpg",
        "author": "TED · Angela Lee Duckworth",
        "level": "Intermediate",
        "category": "Education",
        "duration": 373,
    },
    {
        "id": "yt-8S0FDjFBj8o",
        "title": "How to Sound Smart in Your TEDx Talk",
        "source_type": "youtube",
        "youtube_id": "8S0FDjFBj8o",
        "thumbnail_url": "https://i.ytimg.com/vi/8S0FDjFBj8o/hqdefault.jpg",
        "author": "TEDxNewYork · Will Stephen",
        "level": "Intermediate",
        "category": "Entertainment",
        "duration": 356,
    },
    {
        "id": "yt-eIho2S0ZahI",
        "title": "How to Speak So That People Want to Listen",
        "source_type": "youtube",
        "youtube_id": "eIho2S0ZahI",
        "thumbnail_url": "https://i.ytimg.com/vi/eIho2S0ZahI/hqdefault.jpg",
        "author": "TED · Julian Treasure",
        "level": "Intermediate",
        "category": "Business",
        "duration": 598,
    },
    {
        "id": "yt-arj7oStGLkU",
        "title": "Inside the Mind of a Master Procrastinator",
        "source_type": "youtube",
        "youtube_id": "arj7oStGLkU",
        "thumbnail_url": "https://i.ytimg.com/vi/arj7oStGLkU/hqdefault.jpg",
        "author": "TED · Tim Urban",
        "level": "Advanced",
        "category": "Education",
        "duration": 844,
    },
]

OFFLINE_TTS_LESSONS = [
    {
        "id": "tts-cafe-order",
        "title": "Ordering Coffee at a Local Cafe (Offline Practice)",
        "source_type": "tts",
        "youtube_id": None,
        "thumbnail_url": "",
        "author": "Typtation Studio · Offline Audio",
        "level": "Beginner",
        "category": "Daily Conversation",
        "duration": 60,
        "lines": [
            ("Hi there! What can I get started for you today?", "Oi! O que posso preparar para você hoje?"),
            ("Good morning! Could I have a medium iced latte, please?", "Bom dia! Poderia me dar um iced latte médio, por favor?"),
            ("Sure thing. Would you like regular milk or oat milk?", "Com certeza. Você prefere leite comum ou leite de aveia?"),
            ("Oat milk would be great, thanks.", "Leite de aveia seria ótimo, obrigado."),
            ("Any flavor syrup or extra espresso shot?", "Algum xarope de sabor ou dose extra de espresso?"),
            ("Just a little bit of vanilla, not too sweet.", "Só um pouquinho de baunilha, não muito doce."),
            ("Got it. Can I get you anything to eat from the bakery?", "Entendido. Posso pegar algo para comer da padaria?"),
            ("Actually, yes. I will take a warm almond croissant.", "Na verdade, sim. Vou querer um croissant de amêndoas quentinho."),
            ("That comes to nine dollars and fifty cents.", "Isso dá nove dólares e cinquenta centavos."),
            ("Here is my card. Thanks so much!", "Aqui está meu cartão. Muito obrigado!"),
        ],
    },
    {
        "id": "tts-airport-checkin",
        "title": "Airport & Hotel Check-in Essentials (Offline Practice)",
        "source_type": "tts",
        "youtube_id": None,
        "thumbnail_url": "",
        "author": "Typtation Studio · Offline Audio",
        "level": "Beginner",
        "category": "Travel",
        "duration": 65,
        "lines": [
            ("Welcome! May I see your passport and boarding pass?", "Bem-vindo! Posso ver seu passaporte e cartão de embarque?"),
            ("Here they are. I am flying to London tonight.", "Aqui estão. Estou voando para Londres hoje à noite."),
            ("Are you checking any bags today, or just carry-on?", "Você vai despachar alguma mala hoje, ou apenas bagagem de mão?"),
            ("Just this one suitcase, and my backpack is carry-on.", "Apenas esta mala, e minha mochila é bagagem de mão."),
            ("Please place your suitcase on the scale right here.", "Por favor, coloque sua mala na balança bem aqui."),
            ("Would you prefer a window seat or an aisle seat?", "Você prefere um assento na janela ou no corredor?"),
            ("A window seat would be wonderful if one is available.", "Um assento na janela seria maravilhoso se houver um disponível."),
            ("You are all set! Boarding starts at gate fourteen.", "Tudo pronto! O embarque começa no portão catorze."),
            ("Thank you! How long does security usually take?", "Obrigado! Quanto tempo a segurança costuma levar?"),
            ("About fifteen minutes right now. Have a safe flight!", "Cerca de quinze minutos agora. Tenha um ótimo voo!"),
        ],
    },
]


def seed_initial_videos(conn: sqlite3.Connection) -> None:
    now = datetime.now().isoformat()
    for v in SEED_VIDEOS:
        conn.execute(
            """
            INSERT OR IGNORE INTO videos
            (id, title, source_type, youtube_id, thumbnail_url, author, level, category, duration, views, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                v["id"],
                v["title"],
                v["source_type"],
                v["youtube_id"],
                v["thumbnail_url"],
                v["author"],
                v["level"],
                v["category"],
                v["duration"],
                0,
                now,
            ),
        )
    for lesson in OFFLINE_TTS_LESSONS:
        exists = conn.execute("SELECT 1 FROM videos WHERE id = ?", (lesson["id"],)).fetchone()
        if exists:
            continue
        conn.execute(
            """
            INSERT OR IGNORE INTO videos
            (id, title, source_type, youtube_id, thumbnail_url, author, level, category, duration, views, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                lesson["id"],
                lesson["title"],
                "tts",
                None,
                "",
                lesson["author"],
                lesson["level"],
                lesson["category"],
                lesson["duration"],
                0,
                now,
            ),
        )
        for idx, (en_text, pt_text) in enumerate(lesson["lines"]):
            conn.execute(
                """
                INSERT INTO subtitles (video_id, idx, start_ms, end_ms, text, translation_pt)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (lesson["id"], idx, idx * 5000, (idx + 1) * 5000, en_text, pt_text),
            )
    conn.commit()


# ---------------------------------------------------------------------------
# YouTube Innertube Caption & Metadata Extraction
# ---------------------------------------------------------------------------

def extract_youtube_id(url_or_id: str) -> str:
    text = url_or_id.strip()
    if re.fullmatch(r"[A-Za-z0-9_-]{11}", text):
        return text
    patterns = [
        r"(?:v=|/v/|youtu\.be/|/embed/|/shorts/)([A-Za-z0-9_-]{11})",
    ]
    for pat in patterns:
        m = re.search(pat, text)
        if m:
            return m.group(1)
    raise ValueError("URL ou ID do YouTube inválido.")


def clean_caption_text(raw: str) -> str:
    txt = html.unescape(raw)
    txt = txt.replace("\n", " ").replace("\r", " ")
    # Remove music notes and bracketed sound effects like [Applause], (Laughter)
    txt = re.sub(r"\[[^\]]*\]", "", txt)
    txt = re.sub(r"\([^)]*\)", "", txt)
    txt = txt.replace("♪", "").replace("♫", "")
    txt = re.sub(r"\s+", " ", txt).strip()
    return txt


def fetch_youtube_info_and_captions(video_id: str) -> dict:
    payload = json.dumps(
        {
            "context": {
                "client": {
                    "clientName": "ANDROID",
                    "clientVersion": "20.10.38",
                    "hl": "en",
                }
            },
            "videoId": video_id,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
        data=payload,
        headers={
            "Content-Type": "application/json",
            "User-Agent": "com.google.android.youtube/20.10.38",
        },
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    vd = data.get("videoDetails", {})
    title = vd.get("title") or f"YouTube Video ({video_id})"
    author = vd.get("author") or "YouTube"
    duration = int(vd.get("lengthSeconds") or 0)
    thumbnail = f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"

    tracks = (
        data.get("captions", {})
        .get("playerCaptionsTracklistRenderer", {})
        .get("captionTracks", [])
    )

    # Prefer manual English captions over ASR
    en_tracks = [t for t in tracks if t.get("languageCode", "").startswith("en")]
    en_tracks.sort(key=lambda t: (1 if t.get("kind") == "asr" else 0, 0 if t.get("languageCode") == "en" else 1))

    subtitles = []
    if en_tracks:
        cap_url = en_tracks[0]["baseUrl"]
        cap_req = urllib.request.Request(
            cap_url, headers={"User-Agent": "com.google.android.youtube/20.10.38"}
        )
        with urllib.request.urlopen(cap_req, timeout=12) as cap_resp:
            cap_xml = cap_resp.read().decode("utf-8", errors="ignore")
        subtitles = parse_youtube_xml_captions(cap_xml)

    return {
        "youtube_id": video_id,
        "title": title,
        "author": author,
        "duration": duration,
        "thumbnail_url": thumbnail,
        "subtitles": subtitles,
    }


def parse_youtube_xml_captions(xml_text: str) -> list[dict]:
    root = ET.fromstring(xml_text)
    raw_items = []
    p_nodes = list(root.iter("p"))
    if p_nodes:
        for node in p_nodes:
            t_ms = int(node.attrib.get("t", "0"))
            d_ms = int(node.attrib.get("d", "2500"))
            txt = clean_caption_text("".join(node.itertext()))
            if not txt:
                continue
            if re.match(r"^(Transcriber|Reviewer|Translator|Subtitles):", txt, re.I):
                continue
            raw_items.append({"start_ms": t_ms, "end_ms": t_ms + max(d_ms, 800), "text": txt})
    else:
        for node in root.iter("text"):
            start_s = float(node.attrib.get("start", "0"))
            dur_s = float(node.attrib.get("dur", "2.5"))
            txt = clean_caption_text("".join(node.itertext()))
            if not txt:
                continue
            if re.match(r"^(Transcriber|Reviewer|Translator|Subtitles):", txt, re.I):
                continue
            start_ms = int(start_s * 1000)
            end_ms = int((start_s + max(dur_s, 0.8)) * 1000)
            raw_items.append({"start_ms": start_ms, "end_ms": end_ms, "text": txt})

    # Merge tiny consecutive fragments (< 4 words and close in time) for natural dictation flow
    merged = []
    for item in raw_items:
        if not merged:
            merged.append(item)
            continue
        prev = merged[-1]
        gap = item["start_ms"] - prev["end_ms"]
        prev_words = len(prev["text"].split())
        curr_words = len(item["text"].split())
        ends_sentence = bool(re.search(r"[.!?\"']$", prev["text"]))
        if (
            not ends_sentence
            and gap < 700
            and prev_words < 6
            and (prev_words + curr_words) <= 14
            and (item["end_ms"] - prev["start_ms"]) <= 7500
        ):
            prev["text"] = f"{prev['text']} {item['text']}"
            prev["end_ms"] = max(prev["end_ms"], item["end_ms"])
        else:
            # Ensure non-overlapping end time so loop pauses cleanly
            if prev["end_ms"] > item["start_ms"] and item["start_ms"] > prev["start_ms"] + 400:
                prev["end_ms"] = item["start_ms"]
            merged.append(item)

    return [
        {
            "idx": i,
            "start_ms": m["start_ms"],
            "end_ms": max(m["end_ms"], m["start_ms"] + 900),
            "text": m["text"],
        }
        for i, m in enumerate(merged)
    ]


# ---------------------------------------------------------------------------
# SRT / VTT Parser
# ---------------------------------------------------------------------------

def parse_timestamp_to_ms(ts: str) -> int:
    ts = ts.strip().replace(",", ".")
    parts = ts.split(":")
    if len(parts) == 2:
        h = 0
        m, s = parts
    elif len(parts) == 3:
        h, m, s = parts
    else:
        return 0
    sec_parts = s.split(".")
    sec = int(sec_parts[0])
    ms = int(sec_parts[1].ljust(3, "0")[:3]) if len(sec_parts) > 1 else 0
    return ((int(h) * 3600) + (int(m) * 60) + sec) * 1000 + ms


def parse_srt_or_vtt(content: str) -> list[dict]:
    content = content.replace("\r\n", "\n").replace("\r", "\n")
    blocks = re.split(r"\n\s*\n", content.strip())
    items = []
    time_re = re.compile(
        r"(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})"
    )
    for block in blocks:
        lines = [ln.strip() for ln in block.split("\n") if ln.strip()]
        if not lines:
            continue
        time_line_idx = None
        m = None
        for i, ln in enumerate(lines):
            m = time_re.search(ln)
            if m:
                time_line_idx = i
                break
        if time_line_idx is None or m is None:
            continue
        start_ms = parse_timestamp_to_ms(m.group(1))
        end_ms = parse_timestamp_to_ms(m.group(2))
        text_lines = lines[time_line_idx + 1 :]
        txt = clean_caption_text(re.sub(r"<[^>]+>", "", " ".join(text_lines)))
        if txt:
            items.append(
                {
                    "idx": len(items),
                    "start_ms": start_ms,
                    "end_ms": max(end_ms, start_ms + 900),
                    "text": txt,
                }
            )
    return items


# ---------------------------------------------------------------------------
# Translation Helper
# ---------------------------------------------------------------------------

def translate_text(text: str, target_lang: str = "pt") -> str:
    text = text.strip()
    if not text:
        return ""
    q = urllib.parse.quote(text)
    url = f"https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl={urllib.parse.quote(target_lang)}&dt=t&q={q}"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=8) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return "".join(seg[0] for seg in data[0] if seg and seg[0]).strip()


# ---------------------------------------------------------------------------
# HTTP Request Handler
# ---------------------------------------------------------------------------

class TyptationHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args) -> None:
        # Keep console clean and readable (safe when running under pythonw.exe where stdout is None)
        if not sys.stdout:
            return
        try:
            sys.stdout.write(
                f"[{datetime.now().strftime('%H:%M:%S')}] {self.command} {self.path} -> {args[1] if len(args) > 1 else ''}\n"
            )
            sys.stdout.flush()
        except Exception:
            pass

    def send_json(self, data, status: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        return json.loads(raw)

    def serve_file(self, file_path: Path) -> None:
        if not file_path.exists() or not file_path.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return
        mime, _ = mimetypes.guess_type(str(file_path))
        if not mime:
            mime = "application/octet-stream"
        file_size = file_path.stat().st_size
        range_header = self.headers.get("Range")

        if range_header:
            m = re.match(r"bytes=(\d+)-(\d*)", range_header)
            if m:
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else file_size - 1
                end = min(end, file_size - 1)
                if start <= end < file_size:
                    length = end - start + 1
                    self.send_response(HTTPStatus.PARTIAL_CONTENT)
                    self.send_header("Content-Type", mime)
                    self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Length", str(length))
                    self.end_headers()
                    with open(file_path, "rb") as f:
                        f.seek(start)
                        remaining = length
                        while remaining > 0:
                            chunk = f.read(min(65536, remaining))
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                            remaining -= len(chunk)
                    return

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(file_size))
        if file_path.suffix in {".html", ".js", ".css"}:
            self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        with open(file_path, "rb") as f:
            while True:
                chunk = f.read(65536)
                if not chunk:
                    break
                self.wfile.write(chunk)

    # ---------------- GET ----------------
    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/" or path == "/index.html":
            self.serve_file(STATIC_DIR / "index.html")
            return
        if path.startswith("/static/"):
            rel = path[len("/static/"):].lstrip("/")
            target = (STATIC_DIR / rel).resolve()
            if str(target).startswith(str(STATIC_DIR.resolve())):
                self.serve_file(target)
                return
            self.send_error(HTTPStatus.FORBIDDEN)
            return
        if path.startswith("/media/"):
            rel = path[len("/media/"):].lstrip("/")
            target = (MEDIA_DIR / rel).resolve()
            if str(target).startswith(str(MEDIA_DIR.resolve())):
                self.serve_file(target)
                return
            self.send_error(HTTPStatus.FORBIDDEN)
            return

        if path == "/api/videos":
            self.handle_list_videos()
            return
        if path.startswith("/api/videos/"):
            vid = urllib.parse.unquote(path[len("/api/videos/"):])
            self.handle_get_video(vid)
            return
        if path == "/api/stats/today":
            self.handle_stats_today()
            return
        if path == "/api/notebooks":
            self.handle_list_notebooks()
            return
        if path == "/api/wordbook":
            self.handle_list_wordbook()
            return
        if path == "/api/youtube/search":
            qs = urllib.parse.parse_qs(parsed.query)
            q = (qs.get("q") or [""])[0].strip()
            self.handle_youtube_search(q)
            return

        # SPA fallback
        self.serve_file(STATIC_DIR / "index.html")

    # ---------------- POST ----------------
    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/client/ping":
            qs = urllib.parse.parse_qs(parsed.query)
            cid = (qs.get("id") or ["default"])[0]
            global _CLIENT_SEEN, _LAST_CLOSE_AT
            with _CLIENT_LOCK:
                _ACTIVE_CLIENTS[cid] = time.monotonic()
                _CLIENT_SEEN = True
                _LAST_CLOSE_AT = None
            self.send_json({"ok": True})
            return

        if path == "/api/client/closing":
            qs = urllib.parse.parse_qs(parsed.query)
            cid = (qs.get("id") or ["default"])[0]
            with _CLIENT_LOCK:
                _ACTIVE_CLIENTS.pop(cid, None)
                if not _ACTIVE_CLIENTS:
                    _LAST_CLOSE_AT = time.monotonic()
            self.send_json({"ok": True})
            return

        try:
            body = self.read_json_body()
        except Exception as exc:
            self.send_json({"error": f"JSON inválido: {exc}"}, 400)
            return

        if path == "/api/import/youtube":
            self.handle_import_youtube(body)
        elif path == "/api/import/local":
            self.handle_import_local(body)
        elif path == "/api/import/tts":
            self.handle_import_tts(body)
        elif path == "/api/translate":
            self.handle_translate(body)
        elif path == "/api/progress":
            self.handle_save_progress(body)
        elif path == "/api/notebook/entry":
            self.handle_save_notebook_entry(body)
        elif path == "/api/wordbook":
            self.handle_add_wordbook(body)
        elif path.startswith("/api/videos/") and path.endswith("/subtitles"):
            vid = urllib.parse.unquote(path[len("/api/videos/"):-len("/subtitles")])
            self.handle_update_subtitles(vid, body)
        else:
            self.send_json({"error": "Endpoint não encontrado"}, 404)

    # ---------------- PATCH ----------------
    def do_PATCH(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        try:
            body = self.read_json_body()
        except Exception as exc:
            self.send_json({"error": f"JSON inválido: {exc}"}, 400)
            return

        if path.startswith("/api/wordbook/"):
            wid = path[len("/api/wordbook/"):]
            self.handle_update_wordbook(wid, body)
        else:
            self.send_json({"error": "Endpoint não encontrado"}, 404)

    # ---------------- DELETE ----------------
    def do_DELETE(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path.startswith("/api/videos/"):
            vid = urllib.parse.unquote(path[len("/api/videos/"):])
            conn = get_db()
            row = conn.execute("SELECT media_path FROM videos WHERE id = ?", (vid,)).fetchone()
            conn.execute("DELETE FROM videos WHERE id = ?", (vid,))
            conn.commit()
            conn.close()
            if row and row["media_path"]:
                mp = MEDIA_DIR / row["media_path"]
                if mp.exists():
                    try:
                        mp.unlink()
                    except OSError:
                        pass
            self.send_json({"ok": True})
        elif path.startswith("/api/wordbook/"):
            wid = path[len("/api/wordbook/"):]
            conn = get_db()
            conn.execute("DELETE FROM wordbook WHERE id = ?", (wid,))
            conn.commit()
            conn.close()
            self.send_json({"ok": True})
        else:
            self.send_json({"error": "Endpoint não encontrado"}, 404)

    # ---------------- API Implementations ----------------

    def handle_list_videos(self) -> None:
        conn = get_db()
        rows = conn.execute(
            """
            SELECT v.*,
                   (SELECT COUNT(*) FROM subtitles s WHERE s.video_id = v.id) AS line_count,
                   (SELECT COUNT(*) FROM progress p WHERE p.video_id = v.id AND p.completed = 1) AS completed_count,
                   (SELECT COUNT(*) FROM notebook_entries n WHERE n.video_id = v.id AND n.user_text != '') AS notebook_count
            FROM videos v
            ORDER BY v.created_at DESC
            """
        ).fetchall()
        conn.close()
        self.send_json({"videos": [dict(r) for r in rows]})

    def handle_get_video(self, video_id: str) -> None:
        conn = get_db()
        video = conn.execute("SELECT * FROM videos WHERE id = ?", (video_id,)).fetchone()
        if not video:
            conn.close()
            self.send_json({"error": "Vídeo não encontrado"}, 404)
            return

        video_dict = dict(video)
        subs = conn.execute(
            "SELECT * FROM subtitles WHERE video_id = ? ORDER BY idx ASC", (video_id,)
        ).fetchall()

        # Lazy-load YouTube captions on first open for seeded videos
        if not subs and video_dict["source_type"] == "youtube" and video_dict["youtube_id"]:
            try:
                info = fetch_youtube_info_and_captions(video_dict["youtube_id"])
                fetched_subs = info.get("subtitles", [])
                for s in fetched_subs:
                    conn.execute(
                        """
                        INSERT INTO subtitles (video_id, idx, start_ms, end_ms, text, translation_pt)
                        VALUES (?, ?, ?, ?, ?, '')
                        """,
                        (video_id, s["idx"], s["start_ms"], s["end_ms"], s["text"]),
                    )
                if info.get("duration") and not video_dict.get("duration"):
                    conn.execute("UPDATE videos SET duration = ? WHERE id = ?", (info["duration"], video_id))
                    video_dict["duration"] = info["duration"]
                conn.commit()
                subs = conn.execute(
                    "SELECT * FROM subtitles WHERE video_id = ? ORDER BY idx ASC", (video_id,)
                ).fetchall()
            except Exception as exc:
                video_dict["caption_fetch_error"] = str(exc)

        conn.execute("UPDATE videos SET views = views + 1 WHERE id = ?", (video_id,))
        conn.commit()

        prog = conn.execute(
            "SELECT subtitle_idx, completed, mistakes, mode FROM progress WHERE video_id = ?",
            (video_id,),
        ).fetchall()
        nb = conn.execute(
            "SELECT subtitle_idx, user_text, has_errors, highlights_json, note, replays, updated_at FROM notebook_entries WHERE video_id = ?",
            (video_id,),
        ).fetchall()
        conn.close()

        self.send_json(
            {
                "video": video_dict,
                "subtitles": [dict(s) for s in subs],
                "progress": {r["subtitle_idx"]: dict(r) for r in prog},
                "notebook": {r["subtitle_idx"]: dict(r) for r in nb},
            }
        )

    def handle_import_youtube(self, body: dict) -> None:
        url = (body.get("url") or "").strip()
        level = body.get("level") or "Intermediate"
        category = body.get("category") or "Education"
        manual_srt = (body.get("srt") or "").strip()
        custom_title = (body.get("title") or "").strip()

        try:
            yt_id = extract_youtube_id(url)
        except ValueError as exc:
            self.send_json({"error": str(exc)}, 400)
            return

        try:
            info = fetch_youtube_info_and_captions(yt_id)
        except Exception as exc:
            if not manual_srt:
                self.send_json(
                    {"error": f"Não foi possível obter informações do YouTube: {exc}"},
                    502,
                )
                return
            info = {
                "youtube_id": yt_id,
                "title": custom_title or f"YouTube Video ({yt_id})",
                "author": "YouTube",
                "duration": 0,
                "thumbnail_url": f"https://i.ytimg.com/vi/{yt_id}/hqdefault.jpg",
                "subtitles": [],
            }

        subtitles = parse_srt_or_vtt(manual_srt) if manual_srt else info.get("subtitles", [])
        if not subtitles:
            self.send_json(
                {
                    "error": "Este vídeo não possui legendas em inglês disponíveis automaticamente. Cole um arquivo .SRT/.VTT no campo opcional abaixo para importá-lo!"
                },
                422,
            )
            return

        vid = f"yt-{yt_id}-{uuid.uuid4().hex[:6]}"
        now = datetime.now().isoformat()
        conn = get_db()
        conn.execute(
            """
            INSERT INTO videos (id, title, source_type, youtube_id, thumbnail_url, author, level, category, duration, views, created_at)
            VALUES (?, ?, 'youtube', ?, ?, ?, ?, ?, ?, 0, ?)
            """,
            (
                vid,
                custom_title or info["title"],
                yt_id,
                info["thumbnail_url"],
                info["author"],
                level,
                category,
                info["duration"],
                now,
            ),
        )
        for s in subtitles:
            conn.execute(
                "INSERT INTO subtitles (video_id, idx, start_ms, end_ms, text, translation_pt) VALUES (?, ?, ?, ?, ?, '')",
                (vid, s["idx"], s["start_ms"], s["end_ms"], s["text"]),
            )
        conn.commit()
        conn.close()
        self.send_json({"id": vid, "line_count": len(subtitles)}, 201)

    def handle_import_local(self, body: dict) -> None:
        title = (body.get("title") or "").strip() or "Local Video Lesson"
        filename = (body.get("filename") or "media.mp4").strip()
        media_b64 = body.get("media_base64") or ""
        srt_text = (body.get("srt") or "").strip()
        level = body.get("level") or "Intermediate"
        category = body.get("category") or "Other"

        if not media_b64:
            self.send_json({"error": "Envie um arquivo de vídeo ou áudio (.mp4, .webm, .mp3, .wav)."}, 400)
            return

        subtitles = parse_srt_or_vtt(srt_text) if srt_text else []
        if not subtitles:
            self.send_json({"error": "Envie ou cole legendas no formato .SRT ou .VTT."}, 400)
            return

        ext = Path(filename).suffix.lower()
        if ext not in {".mp4", ".webm", ".ogg", ".mp3", ".wav", ".m4a"}:
            ext = ".mp4"
        vid = f"local-{uuid.uuid4().hex[:10]}"
        saved_name = f"{vid}{ext}"
        if "," in media_b64:
            media_b64 = media_b64.split(",", 1)[1]
        raw_bytes = base64.b64decode(media_b64)
        with open(MEDIA_DIR / saved_name, "wb") as f:
            f.write(raw_bytes)

        duration = int(subtitles[-1]["end_ms"] / 1000) if subtitles else 0
        now = datetime.now().isoformat()
        conn = get_db()
        conn.execute(
            """
            INSERT INTO videos (id, title, source_type, media_path, thumbnail_url, author, level, category, duration, views, created_at)
            VALUES (?, ?, 'local', ?, '', 'Meu Arquivo Local', ?, ?, ?, 0, ?)
            """,
            (vid, title, saved_name, level, category, duration, now),
        )
        for s in subtitles:
            conn.execute(
                "INSERT INTO subtitles (video_id, idx, start_ms, end_ms, text, translation_pt) VALUES (?, ?, ?, ?, ?, '')",
                (vid, s["idx"], s["start_ms"], s["end_ms"], s["text"]),
            )
        conn.commit()
        conn.close()
        self.send_json({"id": vid, "line_count": len(subtitles)}, 201)

    def handle_import_tts(self, body: dict) -> None:
        title = (body.get("title") or "").strip() or "Custom English Script"
        script = (body.get("script") or "").strip()
        level = body.get("level") or "Beginner"
        category = body.get("category") or "Daily Conversation"

        # Split by newlines or sentences
        raw_lines = [ln.strip() for ln in script.splitlines() if ln.strip()]
        if len(raw_lines) == 1:
            raw_lines = [s.strip() for s in re.split(r"(?<=[.!?])\s+", raw_lines[0]) if s.strip()]
        if not raw_lines:
            self.send_json({"error": "Cole pelo menos uma frase em inglês."}, 400)
            return

        vid = f"tts-{uuid.uuid4().hex[:10]}"
        now = datetime.now().isoformat()
        conn = get_db()
        conn.execute(
            """
            INSERT INTO videos (id, title, source_type, thumbnail_url, author, level, category, duration, views, created_at)
            VALUES (?, ?, 'tts', '', 'Roteiro Personalizado (Áudio TTS)', ?, ?, ?, 0, ?)
            """,
            (vid, title, level, category, len(raw_lines) * 5, now),
        )
        for idx, line in enumerate(raw_lines):
            conn.execute(
                "INSERT INTO subtitles (video_id, idx, start_ms, end_ms, text, translation_pt) VALUES (?, ?, ?, ?, ?, '')",
                (vid, idx, idx * 5000, (idx + 1) * 5000, line),
            )
        conn.commit()
        conn.close()
        self.send_json({"id": vid, "line_count": len(raw_lines)}, 201)

    def handle_update_subtitles(self, video_id: str, body: dict) -> None:
        subs = body.get("subtitles") or []
        conn = get_db()
        conn.execute("DELETE FROM subtitles WHERE video_id = ?", (video_id,))
        for idx, s in enumerate(subs):
            txt = (s.get("text") or "").strip()
            if not txt:
                continue
            conn.execute(
                """
                INSERT INTO subtitles (video_id, idx, start_ms, end_ms, text, translation_pt)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    video_id,
                    idx,
                    int(s.get("start_ms", idx * 3000)),
                    int(s.get("end_ms", (idx + 1) * 3000)),
                    txt,
                    s.get("translation_pt", ""),
                ),
            )
        conn.commit()
        conn.close()
        self.send_json({"ok": True})

    def handle_translate(self, body: dict) -> None:
        text = (body.get("text") or "").strip()
        target_lang = body.get("target_lang") or "pt"
        subtitle_id = body.get("subtitle_id")

        if not text:
            self.send_json({"translation": ""})
            return

        if subtitle_id and target_lang == "pt":
            conn = get_db()
            row = conn.execute("SELECT translation_pt FROM subtitles WHERE id = ?", (subtitle_id,)).fetchone()
            conn.close()
            if row and row["translation_pt"]:
                self.send_json({"translation": row["translation_pt"]})
                return

        try:
            translated = translate_text(text, target_lang)
        except Exception as exc:
            self.send_json({"translation": "", "error": str(exc)}, 502)
            return

        if subtitle_id and target_lang == "pt" and translated:
            conn = get_db()
            conn.execute("UPDATE subtitles SET translation_pt = ? WHERE id = ?", (translated, subtitle_id))
            conn.commit()
            conn.close()

        self.send_json({"translation": translated})

    def handle_save_progress(self, body: dict) -> None:
        video_id = body.get("video_id")
        subtitle_idx = int(body.get("subtitle_idx", 0))
        mistakes = int(body.get("mistakes", 0))
        words_caught = int(body.get("words_caught", 0))
        mode = body.get("mode") or "common"
        now = datetime.now().isoformat()
        today = date.today().isoformat()

        conn = get_db()
        conn.execute(
            """
            INSERT INTO progress (video_id, subtitle_idx, completed, mistakes, mode, updated_at)
            VALUES (?, ?, 1, ?, ?, ?)
            ON CONFLICT(video_id, subtitle_idx) DO UPDATE SET
                completed = 1,
                mistakes = MIN(mistakes, excluded.mistakes),
                mode = excluded.mode,
                updated_at = excluded.updated_at
            """,
            (video_id, subtitle_idx, mistakes, mode, now),
        )
        conn.execute(
            """
            INSERT INTO daily_stats (date_str, sentences, words_caught, no_mistakes)
            VALUES (?, 1, ?, ?)
            ON CONFLICT(date_str) DO UPDATE SET
                sentences = sentences + 1,
                words_caught = words_caught + excluded.words_caught,
                no_mistakes = no_mistakes + excluded.no_mistakes
            """,
            (today, words_caught, 1 if mistakes == 0 else 0),
        )
        conn.commit()
        stats = conn.execute("SELECT * FROM daily_stats WHERE date_str = ?", (today,)).fetchone()
        conn.close()
        self.send_json({"stats": dict(stats)})

    def handle_stats_today(self) -> None:
        today = date.today().isoformat()
        conn = get_db()
        row = conn.execute("SELECT * FROM daily_stats WHERE date_str = ?", (today,)).fetchone()
        conn.close()
        if row:
            self.send_json({"stats": dict(row)})
        else:
            self.send_json({"stats": {"date_str": today, "sentences": 0, "words_caught": 0, "no_mistakes": 0}})

    def handle_list_notebooks(self) -> None:
        conn = get_db()
        rows = conn.execute(
            """
            SELECT v.id, v.title, v.level, v.category, v.thumbnail_url,
                   (SELECT COUNT(*) FROM subtitles s WHERE s.video_id = v.id) AS total_lines,
                   COUNT(n.id) AS written_lines,
                   SUM(CASE WHEN n.has_errors = 1 THEN 1 ELSE 0 END) AS red_lines,
                   MAX(n.updated_at) AS last_updated
            FROM videos v
            JOIN notebook_entries n ON n.video_id = v.id
            WHERE n.user_text != ''
            GROUP BY v.id
            ORDER BY last_updated DESC
            """
        ).fetchall()
        conn.close()
        self.send_json({"notebooks": [dict(r) for r in rows]})

    def handle_save_notebook_entry(self, body: dict) -> None:
        video_id = body.get("video_id")
        subtitle_idx = int(body.get("subtitle_idx", 0))
        user_text = body.get("user_text")
        has_errors = body.get("has_errors")
        highlights = body.get("highlights")
        note = body.get("note")
        inc_replay = bool(body.get("increment_replay"))
        now = datetime.now().isoformat()

        conn = get_db()
        existing = conn.execute(
            "SELECT * FROM notebook_entries WHERE video_id = ? AND subtitle_idx = ?",
            (video_id, subtitle_idx),
        ).fetchone()

        final_user_text = user_text if user_text is not None else (existing["user_text"] if existing else "")
        final_has_errors = int(bool(has_errors)) if has_errors is not None else (existing["has_errors"] if existing else 0)
        final_highlights = json.dumps(highlights) if highlights is not None else (existing["highlights_json"] if existing else "[]")
        final_note = note if note is not None else (existing["note"] if existing else "")
        final_replays = (existing["replays"] if existing else 0) + (1 if inc_replay else 0)

        conn.execute(
            """
            INSERT INTO notebook_entries (video_id, subtitle_idx, user_text, has_errors, highlights_json, note, replays, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(video_id, subtitle_idx) DO UPDATE SET
                user_text = excluded.user_text,
                has_errors = excluded.has_errors,
                highlights_json = excluded.highlights_json,
                note = excluded.note,
                replays = excluded.replays,
                updated_at = excluded.updated_at
            """,
            (video_id, subtitle_idx, final_user_text, final_has_errors, final_highlights, final_note, final_replays, now),
        )
        conn.commit()
        conn.close()
        self.send_json({"ok": True, "replays": final_replays})

    def handle_youtube_search(self, query: str) -> None:
        if not query:
            self.send_json({"results": []})
            return
        try:
            payload = json.dumps(
                {
                    "context": {
                        "client": {
                            "clientName": "WEB",
                            "clientVersion": "2.20241101.00.00",
                            "hl": "en",
                        }
                    },
                    "query": query,
                }
            ).encode("utf-8")
            req = urllib.request.Request(
                "https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
                data=payload,
                headers={"Content-Type": "application/json", "User-Agent": "Mozilla/5.0"},
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))

            results = []
            seen = set()

            def walk(obj):
                if isinstance(obj, dict):
                    if "videoRenderer" in obj:
                        vr = obj["videoRenderer"]
                        vid = vr.get("videoId")
                        title = "".join(r.get("text", "") for r in vr.get("title", {}).get("runs", []))
                        author = "".join(r.get("text", "") for r in vr.get("ownerText", {}).get("runs", []))
                        dur = vr.get("lengthText", {}).get("simpleText", "")
                        if vid and title and vid not in seen:
                            seen.add(vid)
                            results.append(
                                {
                                    "youtube_id": vid,
                                    "title": title,
                                    "author": author,
                                    "duration_text": dur,
                                    "thumbnail_url": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                                }
                            )
                    for v in obj.values():
                        walk(v)
                elif isinstance(obj, list):
                    for it in obj:
                        walk(it)

            walk(data)
            self.send_json({"results": results[:10]})
        except Exception as exc:
            self.send_json({"error": str(exc), "results": []}, 502)

    def handle_list_wordbook(self) -> None:
        conn = get_db()
        rows = conn.execute("SELECT * FROM wordbook ORDER BY next_review_at ASC, created_at DESC").fetchall()
        conn.close()
        self.send_json({"words": [dict(r) for r in rows]})

    def handle_add_wordbook(self, body: dict) -> None:
        word = (body.get("word") or "").strip().lower()
        translation = (body.get("translation") or "").strip()
        context = (body.get("context_sentence") or "").strip()
        video_id = body.get("video_id")
        if not word:
            self.send_json({"error": "Palavra vazia"}, 400)
            return

        if not translation:
            try:
                translation = translate_text(word, "pt")
            except Exception:
                translation = ""

        now = datetime.now().isoformat()
        conn = get_db()
        conn.execute(
            """
            INSERT INTO wordbook (word, translation, context_sentence, video_id, mastery, next_review_at, created_at)
            VALUES (?, ?, ?, ?, 0, ?, ?)
            ON CONFLICT(word) DO UPDATE SET
                translation = CASE WHEN excluded.translation != '' THEN excluded.translation ELSE wordbook.translation END,
                context_sentence = CASE WHEN excluded.context_sentence != '' THEN excluded.context_sentence ELSE wordbook.context_sentence END
            """,
            (word, translation, context, video_id, now, now),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM wordbook WHERE word = ?", (word,)).fetchone()
        conn.close()
        self.send_json({"word": dict(row)}, 201)

    def handle_update_wordbook(self, wid: str, body: dict) -> None:
        rating = body.get("rating", "good")  # again, good, easy
        conn = get_db()
        row = conn.execute("SELECT * FROM wordbook WHERE id = ?", (wid,)).fetchone()
        if not row:
            conn.close()
            self.send_json({"error": "Palavra não encontrada"}, 404)
            return
        mastery = row["mastery"]
        if rating == "again":
            mastery = 0
            delta = timedelta(minutes=10)
        elif rating == "easy":
            mastery = min(3, mastery + 2)
            delta = timedelta(days=4 if mastery >= 3 else 2)
        else:
            mastery = min(3, mastery + 1)
            delta = timedelta(days=1 if mastery == 1 else (3 if mastery == 2 else 7))
        next_review = (datetime.now() + delta).isoformat()
        conn.execute(
            "UPDATE wordbook SET mastery = ?, next_review_at = ? WHERE id = ?",
            (mastery, next_review, wid),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM wordbook WHERE id = ?", (wid,)).fetchone()
        conn.close()
        self.send_json({"word": dict(updated)})


def _start_auto_shutdown_watchdog(server: ThreadingHTTPServer) -> None:
    def _watch() -> None:
        while True:
            time.sleep(0.5)
            now = time.monotonic()
            should_stop = False
            with _CLIENT_LOCK:
                stale = [cid for cid, ts in _ACTIVE_CLIENTS.items() if now - ts > 90.0]
                for cid in stale:
                    _ACTIVE_CLIENTS.pop(cid, None)

                if not _CLIENT_SEEN:
                    if now - _SERVER_STARTED_AT > 30.0:
                        should_stop = True
                elif not _ACTIVE_CLIENTS:
                    if _LAST_CLOSE_AT is None or (now - _LAST_CLOSE_AT) >= 3.5:
                        should_stop = True

            if should_stop:
                try:
                    server.shutdown()
                except Exception:
                    pass
                return

    threading.Thread(target=_watch, daemon=True).start()


def main() -> None:
    # Under pythonw.exe (windowless), sys.stdout / sys.stderr are None
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")

    init_db()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), TyptationHandler)
    if AUTO_SHUTDOWN:
        _start_auto_shutdown_watchdog(server)
    print(f"Outloud rodando em http://localhost:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nEncerrando servidor...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
