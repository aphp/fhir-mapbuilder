"""Sync the selected plugin without executing upstream code.

Without options, restore the managed files of the locked revision.
"""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
LOCK = "skills-lock.json"
LICENSE = ".agents/LICENSE-mattpocock"
RELEASE_TAG = re.compile(r"refs/tags/v(\d+)\.(\d+)\.(\d+)")
MANAGED_PATH = re.compile(r"\.agents/LICENSE-mattpocock|\.(agents|claude)/skills/[\w-]+/[\w./-]+")


class SyncError(Exception):
    """A refusal the user has to resolve, reported without a traceback."""


def digest(data):
    return hashlib.sha256(data.replace(b"\r\n", b"\n")).hexdigest()


def read_json(path, missing):
    if not path.exists():
        raise SyncError(missing)
    return json.loads(path.read_bytes())


def version_key(version):
    return tuple(int(part) for part in version.removeprefix("v").split("."))


def latest_release(repository):
    """Return the highest vX.Y.Z tag of the repository."""
    try:
        refs = subprocess.check_output(["git", "ls-remote", "--tags", "--refs", repository, "v*"]).decode()
    except subprocess.CalledProcessError as error:
        raise SyncError(f"Cannot list the release tags of {repository}") from error
    releases = []
    for line in refs.splitlines():
        match = RELEASE_TAG.fullmatch(line.split("\t")[-1])
        if match:
            releases.append(tuple(int(part) for part in match.groups()))
    if not releases:
        raise SyncError(f"{repository} has no vX.Y.Z release tag")
    return "v{}.{}.{}".format(*max(releases))


def snapshot(repository, ref):
    with tempfile.TemporaryDirectory() as tmp:
        def git(*args):
            return subprocess.check_output(["git", "-c", "core.autocrlf=false", *args], cwd=tmp)

        try:
            git("init", "-q")
            git("fetch", "-q", "--depth=1", "--no-tags", repository, ref)
            sha = git("rev-parse", "FETCH_HEAD^{commit}").decode().strip()
            archive = git("archive", sha, ".claude-plugin/plugin.json", "skills", "LICENSE")
        except subprocess.CalledProcessError as error:
            raise SyncError(f"Cannot read {ref} from {repository}: git {error.cmd[3]} failed") from error
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        return sha, {m.name: tar.extractfile(m).read() for m in tar if m.isfile()}


def managed_files(source, plugin, exclude):
    """Map each managed path to its content: the selected skills, their shortcuts and the license."""
    manifest = json.loads(source[".claude-plugin/plugin.json"])
    if manifest.get("name") != plugin or not manifest.get("skills"):
        raise SyncError(f"Upstream plugin is not {plugin} or selects no skill")
    files = {LICENSE: source["LICENSE"]}
    names = set()
    for entry in manifest["skills"]:
        prefix = entry.removeprefix("./").rstrip("/") + "/"
        if not re.fullmatch(r"skills/(?:[\w-]+/)+", prefix):
            raise SyncError(f"Unexpected skill path {entry}")
        name = prefix.split("/")[-2]
        if name in names:
            raise SyncError(f"Duplicate skill {name}")
        names.add(name)
        if name in exclude:
            continue
        base = f".agents/skills/{name}"
        for path, data in source.items():
            if path.startswith(prefix):
                files[f"{base}/{path[len(prefix):]}"] = data
        if f"{base}/SKILL.md" not in files:
            raise SyncError(f"Skill {name} has no SKILL.md")
        body = files[f"{base}/SKILL.md"].decode("utf-8-sig").replace("\r\n", "\n")
        header, sep, _ = body.partition("\n---\n")
        if not header.startswith("---\n") or not sep:
            raise SyncError(f"Missing front matter in {name}")
        files[f".claude/skills/{name}/SKILL.md"] = (
            f"{header}\n---\n\nRead and follow `{base}/SKILL.md` from the repository root. "
            f"Resolve relative paths from `{base}/`.\n\n$ARGUMENTS\n"
        ).encode()
    unknown = set(exclude) - names
    if unknown:
        raise SyncError(f"skills.json excludes unknown skills: {', '.join(sorted(unknown))}")
    return manifest["version"], files


def pending_changes(root, locked_hashes, fetched_hashes):
    """Return the managed paths to write or retire, refusing before any of them is touched."""
    pending = []
    for key in sorted(locked_hashes.keys() | fetched_hashes.keys()):
        if not MANAGED_PATH.fullmatch(key):
            raise SyncError(f"Unexpected managed path {key}")
        path = root / key
        if any(part.startswith(".") for part in key.split("/")[1:]) or path.resolve() != path or path.is_symlink():
            raise SyncError(f"Unsafe managed path {key}")
        current = digest(path.read_bytes()) if path.exists() else None
        if current == fetched_hashes.get(key):
            continue
        if current and current != locked_hashes.get(key):
            raise SyncError(f"Refusing to overwrite local changes in {key}")
        pending.append(key)
    return pending


def apply(root, pending, files):
    for key in pending:
        path = root / key
        if key in files:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(files[key])
            continue
        path.unlink()
        for parent in path.parents:
            if parent == root or any(parent.iterdir()):
                break
            parent.rmdir()


def sync(root, update=None, mirror=None):
    """Restore the locked revision, or with `update` (a ref, or "" for the latest release) move the lock."""
    config = read_json(root / "skills.json", "Missing skills.json")
    exclude = sorted(config.get("exclude", []))
    if update is None:
        locked = read_json(root / LOCK, f"Missing {LOCK}. Use --update to initialize.")
    else:
        locked = json.loads((root / LOCK).read_bytes()) if (root / LOCK).exists() else {"files": {}}
    repository = mirror or config["repository"]
    release = latest_release(repository) if update == "" else None
    if release and "version" in locked and version_key(release) <= version_key(locked["version"]):
        return f"{config['plugin']} {locked['version']} at {locked['commit']} is not older than {release}, kept"
    ref = locked["commit"] if update is None else update or f"refs/tags/{release}"
    sha, source = snapshot(repository, ref)
    version, files = managed_files(source, config["plugin"], exclude)
    if release and release != f"v{version}":
        raise SyncError(f"Release {release} declares version {version} in its plugin.json")
    fetched = dict(repository=config["repository"], plugin=config["plugin"], version=version,
                   commit=sha, exclude=exclude, files={key: digest(data) for key, data in files.items()})
    if update is None and locked != fetched:
        raise SyncError("Snapshot differs from lock. Review skills.json and use --update.")
    pending = pending_changes(root, locked["files"], fetched["files"])
    apply(root, pending, files)
    if locked != fetched:
        (root / LOCK).write_text(json.dumps(fetched, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    return f"{config['plugin']} {version} at {sha}, {len(pending)} files changed"


def check(root):
    """Compare the managed files with the lock, offline."""
    config = read_json(root / "skills.json", "Missing skills.json")
    locked = read_json(root / LOCK, f"Missing {LOCK}")
    if sorted(config.get("exclude", [])) != locked.get("exclude", []):
        raise SyncError(f"skills.json and {LOCK} exclude different skills. Run scripts/sync-skills.py --update.")
    drift = []
    for key, expected in sorted(locked["files"].items()):
        path = root / key
        if not path.is_file():
            drift.append(f"missing:  {key}")
        elif digest(path.read_bytes()) != expected:
            drift.append(f"modified: {key}")
    if drift:
        raise SyncError(
            "Managed skill files differ from the lock. Restore them with scripts/sync-skills.py, "
            "or change them upstream:\n  " + "\n  ".join(drift)
        )
    return f"{len(locked['files'])} managed files match {LOCK}"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--update", nargs="?", const="", metavar="REF",
                      help="Move the lock to the latest vX.Y.Z release, or to REF")
    mode.add_argument("--check", action="store_true", help="Compare managed files with the lock, offline")
    parser.add_argument("--mirror", help="Fetch from a local Git mirror instead of the configured repository")
    args = parser.parse_args(argv)
    try:
        print(check(ROOT) if args.check else sync(ROOT, args.update, args.mirror))
    except SyncError as error:
        print(f"sync-skills: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
