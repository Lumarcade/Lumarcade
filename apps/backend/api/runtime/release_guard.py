"""Offline release policy. Never log matched strings."""
import hashlib
import getpass
import os
import re
import zipfile
from pathlib import Path
from urllib.parse import unquote
from html import unescape
import unicodedata

RULES = {
    "path": r"(?i)\b[a-z]:[\\/]|\\\\|/users/|/home/",
    "address": r"\b(?:\d{1,3}\.){3}\d{1,3}\b|localhost|fe80:",
    "identity": r"[\w.+-]+@[\w.-]+\.\w+|用户名\s*[:：]|账户名\s*[:：]|github_pat_|gh[pousr]_|Bearer\s+\S+",
    "private": r"本机实测|真实库|核对|验证|与安装前一致|私人对话",
    "count": r"(?:照片|视频|人脸|文件|相册|用户|私密条目)[数共计量有约为\s|:：]*\d|[0-9一二两三四五六七八九十百千万]+\s*[个张段条位份名部]?\s*(?:照片|视频|人脸|文件|相册|用户|私密条目)",
}

def notes(value, version):
    s = unicodedata.normalize("NFKC", unescape(unquote(value))).replace("\u200b","")
    s = re.sub(r"\b1\.[678]\.0\.\d{1,3}\b", "", s.replace(version,"")).replace("<局域网地址>","")
    s = re.sub(r"随机\s*\d+\s*个", "随机", s)
    for key, pattern in RULES.items():
        if re.search(pattern,s,re.I):
            raise ValueError(key)
    account = getpass.getuser()
    if account and account.casefold() in s.casefold():
        raise ValueError("account")
    if re.search(r"AI\s*(局部)?(时序)?修复|ComfyUI",s,re.I):
        if "需要自行安装并启动 ComfyUI" not in s or "docs/AI修复-ComfyUI安装说明.md" not in s:
            raise ValueError("ComfyUI")
    if version in {"1.6.0.76","1.6.0.84","1.6.0.85"} and "一次性包含" not in s:
        raise ValueError("batch")

def digest(path):
    with open(path,"rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()

def package(path):
    with zipfile.ZipFile(path) as z:
        seen = set()
        for item in z.infolist():
            name = item.filename.casefold().replace("\\","/")
            parts = name.split("/")
            if (name in seen or parts[0]!="librephotos" or len(parts)<2 or ":" in name
                or any(p in {"..",".git","vault","photos","backups","logs",".env","ai_restore_config.json","credentials.json"} for p in parts)
                or parts[1]=="data" or any(p.endswith((" ", ".")) for p in parts)
                or any(p.startswith(".env.") for p in parts)
                or (name=="librephotos/certifi/cacert.pem" and b"PRIVATE KEY" in z.read(item)) or (name!="librephotos/certifi/cacert.pem" and name.endswith((".sqlite3",".db",".sqlite",".log",".bak",".key",".pem",".pfx")))
                or item.external_attr >> 28 == 10):
                raise ValueError("archive policy")
            seen.add(name)
        if not any(n.endswith(".exe") for n in seen):
            raise ValueError("missing executable")
        return sorted(((x.file_size,x.filename) for x in z.infolist()), reverse=True)[:10]

def check(path, name, sha, body, version):
    notes(body, version)
    if name != f"librephotos-{version}-windows-x64.zip":
        raise ValueError("name")
    top = package(path)
    h = digest(path)
    if [h,name] not in [line.split() for line in sha.splitlines()] or any(
        line.split() not in ([h,name],[h,"librephotos-windows-x64.zip"]) for line in sha.splitlines() if line.strip()):
        raise ValueError("checksum")
    return top
