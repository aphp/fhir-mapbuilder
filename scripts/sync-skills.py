"""Sync the selected plugin without executing upstream code."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
LOCK = ROOT / "skills-lock.json"


def digest(data):
    return hashlib.sha256(data.replace(b"\r\n", b"\n")).hexdigest()


def snapshot(repository, ref):
    with tempfile.TemporaryDirectory() as tmp:
        def git(*args):
            return subprocess.check_output(["git", "-c", "core.autocrlf=false", *args], cwd=tmp)

        git("init", "-q")
        git("fetch", "-q", "--depth=1", "--no-tags", repository, ref)
        sha = git("rev-parse", "FETCH_HEAD").decode().strip()
        archive = git("archive", sha, ".claude-plugin/plugin.json", "skills", "LICENSE")
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        return sha, {m.name: tar.extractfile(m).read() for m in tar if m.isfile()}


def generate(source, plugin):
    manifest = json.loads(source[".claude-plugin/plugin.json"])
    if manifest["name"] != plugin or not manifest["skills"]:
        raise ValueError("Unexpected plugin or empty selection")
    files = {".agents/LICENSE-mattpocock": source["LICENSE"]}
    for entry in manifest["skills"]:
        prefix = entry.removeprefix("./").rstrip("/") + "/"
        if not re.fullmatch(r"skills/(?:[\w-]+/)+", prefix):
            raise ValueError(entry)
        name = prefix.split("/")[-2]
        base = f".agents/skills/{name}"
        if f"{base}/SKILL.md" in files:
            raise ValueError(f"Duplicate skill {name}")
        for path, data in source.items():
            if path.startswith(prefix):
                files[f"{base}/{path[len(prefix):]}"] = data
        body = files[f"{base}/SKILL.md"].decode("utf-8-sig").replace("\r\n", "\n")
        header, sep, _ = body.partition("\n---\n")
        if not header.startswith("---\n") or not sep:
            raise ValueError(f"Missing front matter in {name}")
        files[f".claude/skills/{name}/SKILL.md"] = (
            f"{header}\n---\n\nRead and follow `{base}/SKILL.md` from the repository root. "
            f"Resolve relative paths from `{base}/`.\n\n$ARGUMENTS\n"
        ).encode()
    return manifest["version"], files


def sync(update, mirror):
    config = json.loads((ROOT / "skills.json").read_bytes())
    old = json.loads(LOCK.read_bytes()) if LOCK.exists() else {"files": {}}
    if not update and not LOCK.exists():
        raise SystemExit("Missing skills-lock.json. Use --update to initialize.")
    ref = config["branch"] if update else old["commit"]
    sha, source = snapshot(mirror or config["repository"], ref)
    version, files = generate(source, config["plugin"])
    hashes = {key: digest(data) for key, data in files.items()}
    new = dict(repository=config["repository"], plugin=config["plugin"],
               version=version, commit=sha, files=hashes)
    if not update and old != new:
        raise SystemExit("Snapshot differs from lock. Review configuration and use --update.")

    # Validate all destinations before replacing or retiring any managed file.
    pending = []
    for key in sorted(old["files"].keys() | files.keys()):
        if not re.fullmatch(r"\.agents/LICENSE-mattpocock|\.(agents|claude)/skills/[\w-]+/[\w./-]+", key):
            raise ValueError(key)
        path = ROOT / key
        if any(part.startswith(".") for part in key.split("/")[1:]) or path.resolve() != path or path.is_symlink():
            raise ValueError(key)
        current = digest(path.read_bytes()) if path.exists() else None
        if current == hashes.get(key):
            continue
        if current and current != old["files"].get(key):
            raise SystemExit(f"Refusing to overwrite local changes in {key}")
        pending.append((key, path))
    for key, path in pending:
        if key in files:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(files[key])
        else:
            path.unlink()
    if old != new:
        LOCK.write_text(json.dumps(new, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    print(f"{config['plugin']} {version} at {sha}, {len(pending)} files changed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--update", action="store_true", help="Follow the configured branch")
    parser.add_argument("--mirror", help="Use a local Git mirror for offline sync")
    args = parser.parse_args()
    sync(args.update, args.mirror)
