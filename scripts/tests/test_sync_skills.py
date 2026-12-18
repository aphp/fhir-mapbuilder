"""Tests for scripts/sync-skills.py, against a throwaway upstream repository.

Run from the repository root: python -m unittest discover -s scripts/tests
"""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "sync-skills.py"
spec = importlib.util.spec_from_file_location("sync_skills", SCRIPT)
sync_skills = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync_skills)


def skill(name, body="Do the thing."):
    return {f"skills/{name}/SKILL.md": f"---\nname: {name}\ndescription: {name}\n---\n\n{body}\n"}


class Upstream:
    """A local Git repository laid out like the upstream plugin."""

    def __init__(self, path):
        self.path = path
        self.git("init", "-q", "-b", "main")

    def git(self, *args):
        return subprocess.check_output(
            ["git", "-c", "user.name=test", "-c", "user.email=test@example.invalid",
             "-c", "core.autocrlf=false", *args], cwd=self.path).decode().strip()

    def commit(self, files, version="1.0.0", tag=None):
        """Commit a snapshot declaring `version`; tag it when `tag` is given, "release" meaning v<version>."""
        skills = sorted({p.split("/")[1] for p in files})
        files = {
            ".claude-plugin/plugin.json": json.dumps(
                {"name": "demo", "version": version, "skills": [f"./skills/{s}" for s in skills]}),
            "LICENSE": "MIT\n",
            **files,
        }
        self.git("rm", "-rq", "--ignore-unmatch", ".")
        for path, text in files.items():
            target = self.path / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text, encoding="utf-8", newline="\n")
        self.git("add", "-A")
        self.git("commit", "-qm", "snapshot")
        if tag:
            self.git("tag", "-a", "-m", "release", f"v{version}" if tag == "release" else tag)
        return self.git("rev-parse", "HEAD")


class SyncSkillsTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name).resolve()
        (base / "upstream").mkdir()
        (base / "repo").mkdir()
        self.upstream = Upstream(base / "upstream")
        self.root = base / "repo"
        self.configure()

    def configure(self, **extra):
        config = {"repository": "https://example.invalid/demo.git", "plugin": "demo", **extra}
        (self.root / "skills.json").write_text(json.dumps(config), encoding="utf-8")

    def sync(self, update=None):
        return sync_skills.sync(self.root, update, mirror=str(self.upstream.path))

    def lock(self):
        return json.loads((self.root / "skills-lock.json").read_bytes())

    def test_update_writes_skills_shortcuts_and_lock(self):
        sha = self.upstream.commit(skill("alpha"), tag="release")
        self.sync(update="")
        self.assertEqual(self.lock()["commit"], sha)
        self.assertIn("Do the thing.", (self.root / ".agents/skills/alpha/SKILL.md").read_text())
        shortcut = (self.root / ".claude/skills/alpha/SKILL.md").read_text()
        self.assertIn("Read and follow `.agents/skills/alpha/SKILL.md`", shortcut)
        sync_skills.check(self.root)

    def test_restore_brings_back_a_missing_file(self):
        self.upstream.commit(skill("alpha"), tag="release")
        self.sync(update="")
        (self.root / ".agents/skills/alpha/SKILL.md").unlink()
        self.sync()
        self.assertTrue((self.root / ".agents/skills/alpha/SKILL.md").is_file())

    def test_restore_stays_on_the_locked_revision(self):
        first = self.upstream.commit(skill("alpha"), tag="release")
        self.sync(update="")
        self.upstream.commit(skill("alpha", "Changed upstream."))
        (self.root / ".agents/skills/alpha/SKILL.md").unlink()
        self.sync()
        self.assertEqual(self.lock()["commit"], first)
        self.assertIn("Do the thing.", (self.root / ".agents/skills/alpha/SKILL.md").read_text())

    def test_local_edits_block_an_update(self):
        self.upstream.commit(skill("alpha"), tag="release")
        self.sync(update="")
        (self.root / ".agents/skills/alpha/SKILL.md").write_text("edited", encoding="utf-8")
        self.upstream.commit(skill("alpha", "Changed upstream."), version="1.1.0", tag="release")
        with self.assertRaisesRegex(sync_skills.SyncError, "local changes"):
            self.sync(update="")
        self.assertEqual((self.root / ".agents/skills/alpha/SKILL.md").read_text(), "edited")

    def test_check_reports_modified_and_missing_files(self):
        self.upstream.commit({**skill("alpha"), **skill("beta")}, tag="release")
        self.sync(update="")
        (self.root / ".agents/skills/alpha/SKILL.md").write_text("edited", encoding="utf-8")
        (self.root / ".claude/skills/beta/SKILL.md").unlink()
        with self.assertRaises(sync_skills.SyncError) as raised:
            sync_skills.check(self.root)
        self.assertIn("modified: .agents/skills/alpha/SKILL.md", str(raised.exception))
        self.assertIn("missing:  .claude/skills/beta/SKILL.md", str(raised.exception))

    def test_check_reports_an_exclude_the_lock_does_not_record(self):
        self.upstream.commit({**skill("alpha"), **skill("beta")}, tag="release")
        self.sync(update="")
        self.configure(exclude=["beta"])
        with self.assertRaisesRegex(sync_skills.SyncError, "exclude different skills"):
            sync_skills.check(self.root)

    def test_exclude_at_the_locked_revision_retires_the_skill_and_its_folders(self):
        sha = self.upstream.commit({**skill("alpha"), **skill("beta")}, tag="release")
        self.sync(update="")
        self.upstream.commit({**skill("alpha", "Newer."), **skill("beta")})
        self.configure(exclude=["beta"])
        self.sync(update=sha)
        self.assertEqual(self.lock()["commit"], sha)
        self.assertEqual(self.lock()["exclude"], ["beta"])
        self.assertFalse((self.root / ".agents/skills/beta").exists())
        self.assertFalse((self.root / ".claude/skills/beta").exists())
        self.assertIn("Do the thing.", (self.root / ".agents/skills/alpha/SKILL.md").read_text())
        sync_skills.check(self.root)

    def test_exclude_of_an_unknown_skill_is_refused(self):
        self.upstream.commit(skill("alpha"), tag="release")
        self.configure(exclude=["gamma"])
        with self.assertRaisesRegex(sync_skills.SyncError, "unknown skills: gamma"):
            self.sync(update="")

    def test_skill_without_skill_md_is_refused(self):
        self.upstream.commit({"skills/alpha/README.md": "no skill here\n"}, tag="release")
        with self.assertRaisesRegex(sync_skills.SyncError, "alpha has no SKILL.md"):
            self.sync(update="")

    def test_update_follows_the_highest_release_not_the_branch_tip(self):
        self.upstream.commit(skill("alpha", "Ten."), version="1.10.0", tag="release")
        nine = self.upstream.commit(skill("alpha", "Nine."), version="1.9.0", tag="release")
        self.upstream.commit(skill("alpha", "Unreleased."), version="1.10.0")
        self.upstream.git("tag", "nightly")
        self.sync(update="")
        self.assertEqual(self.lock()["version"], "1.10.0")
        self.assertNotEqual(self.lock()["commit"], nine)
        self.assertIn("Ten.", (self.root / ".agents/skills/alpha/SKILL.md").read_text())

    def test_lock_records_the_commit_of_an_annotated_tag(self):
        sha = self.upstream.commit(skill("alpha"), tag="release")
        self.sync(update="")
        self.assertEqual(self.lock()["commit"], sha)

    def test_release_whose_plugin_version_differs_from_its_tag_is_refused(self):
        self.upstream.commit(skill("alpha"), version="1.0.0", tag="v2.0.0")
        with self.assertRaisesRegex(sync_skills.SyncError, "v2.0.0 declares version 1.0.0"):
            self.sync(update="")

    def test_update_without_any_release_is_refused(self):
        self.upstream.commit(skill("alpha"))
        with self.assertRaisesRegex(sync_skills.SyncError, "no vX.Y.Z release tag"):
            self.sync(update="")

    def test_update_never_moves_back_from_a_pinned_ref(self):
        self.upstream.commit(skill("alpha"), version="1.3.0", tag="release")
        pinned = self.upstream.commit(skill("alpha", "Unreleased fix."), version="1.3.0")
        self.sync(update=pinned)
        self.assertIn("kept", self.sync(update=""))
        self.assertEqual(self.lock()["commit"], pinned)
        self.upstream.commit(skill("alpha", "Next release."), version="1.4.0", tag="release")
        self.sync(update="")
        self.assertEqual(self.lock()["version"], "1.4.0")

    def test_main_reports_errors_without_a_traceback(self):
        empty = tempfile.TemporaryDirectory()
        self.addCleanup(empty.cleanup)
        original = sync_skills.ROOT
        sync_skills.ROOT = Path(empty.name).resolve()
        self.addCleanup(setattr, sync_skills, "ROOT", original)
        self.assertEqual(sync_skills.main(["--check"]), 1)


if __name__ == "__main__":
    unittest.main()
