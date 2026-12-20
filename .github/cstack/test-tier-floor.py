#!/usr/bin/env python3
"""Regression tests for tier-floor.py. Run: python3 .github/cstack/test-tier-floor.py"""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent
SCRIPT = HERE / "tier-floor.py"
TEMPLATE_MAP = HERE / "tier-map.json"

MAP = {
    "version": 1,
    "default": "B",
    "paths": {
        "A": ["docs/", "README.md"],
        "B": ["src/"],
        "C": ["src/engine/projection.ts", ".github/"],
        "D": [".env*"],
    },
    "suffixes": {"A": [".test.ts"]},
}

RECURSIVE_MAP = {
    "version": 1,
    "default": "B",
    "paths": {
        "A": [
            "docs/",
            "tests/",
            "tests/fixtures/deep/nested/",
            "tests/fixtures/.env",
            "**/README.md",
        ],
        "B": ["src/"],
        "C": ["migrations/", "src/engine/projection.ts", ".github/"],
        "D": ["**/.env*", "**/secrets.json"],
    },
    "suffixes": {"A": [".test.ts"]},
}

PRECEDENCE_MAP = {
    "version": 1,
    "default": "B",
    "paths": {
        "A": [".env.example", "config.local*"],
        "C": ["config.local"],
        "D": [".env.example*"],
    },
}

CASES = [
    # (files, declared, expected exit, why)
    (["docs/x.md"], "A", 0, "a docs change is A"),
    (["docs/x.md"], "B", 0, "declaring above the floor is allowed"),
    (["docs/x.md"], "C", 0, "any higher tier is allowed"),
    (["README.md"], "A", 0, "an exact file rule applies"),
    (["src/app/ui.tsx"], "B", 0, "src is B by default"),
    (["src/app/ui.tsx"], "A", 1, "declaring below the floor fails"),
    (["src/engine/projection.ts"], "B", 1, "an exact C rule beats the src prefix"),
    (["src/engine/engine.test.ts"], "A", 0, "a test suffix is A"),
    (["src/engine/projection.test.ts"], "A", 0, "a suffix beats a shorter prefix"),
    (["src/jurisdictions/ie/rules.ts"], "A", 1, "unknown paths take the default"),
    ([".github/cstack/tier-map.json"], "B", 1, "the map is inside a C path"),
    (["lib/new.ts"], "B", 0, "an unlisted path takes the default"),
    (["docs/a.md", "src/b.ts"], "B", 0, "the floor is the highest file"),
    (["docs/a.md", "src/b.ts"], "A", 1, "one high-consequence file raises it"),
    ([".env"], "D", 0, "trailing-* glob_prefix matches exact stem"),
    ([".env"], "C", 1, "trailing-* glob_prefix rejects lower tier"),
    ([".env.example"], "C", 1, "trailing-* glob_prefix matches dotted variant"),
    ([".envrc"], "C", 1, "trailing-* glob_prefix matches suffixless variant"),
    ([".env.staging"], "D", 0, "trailing-* glob_prefix accepts matching tier"),
    (["sub/.env"], "B", 0, "root-anchored glob_prefix does not match nested path"),
    (["lib/new.ts"], "A", 1, "unlisted path falls back to map default B"),
    ([], "A", 0, "an empty diff has no floor"),
    (["src/b.ts"], "", 1, "a missing declared tier fails"),
    (["src/b.ts"], "Z", 1, "an invalid tier fails"),
]

NULL_CASES = [
    ([".env\nprod"], "C", 1, "NUL mode rejects newline-in-filename bypass of .env*"),
    ([".env\"quote"], "C", 1, "NUL mode rejects quote-in-filename bypass of .env*"),
    ([".env\u2028sep"], "C", 1, "NUL mode rejects U+2028 line separator bypass of .env*"),
    (["src/engine/projection.ts", ".env\nprod"], "D", 0, "NUL mode allows declared D"),
    (["docs/a\nsrc/engine/projection.ts"], "A", 0, "NUL mode keeps newline filename as one docs/ path instead of splitting"),
]

RECURSIVE_CASES = [
    ([".env"], "C", 1, "**/.env* floors root .env at D"),
    ([".env"], "D", 0, "**/.env* accepts D for root .env"),
    ([".env.local"], "C", 1, "**/.env* floors root .env.local at D"),
    ([".envrc"], "C", 1, "**/.env* floors root .envrc at D"),
    (["tests/fixtures/.env"], "C", 1, "**/.env* outranks Tier A tests/ prefix and lower-tier exact path"),
    (["tests/fixtures/.env"], "D", 0, "**/.env* accepts D for tests/fixtures/.env"),
    (["tests/fixtures/deep/nested/.env.local"], "C", 1, "**/.env* outranks long Tier A directory prefix"),
    (["tests/fixtures/deep/nested/.env.local"], "D", 0, "**/.env* accepts D under long Tier A directory prefix"),
    (["src/.env.local"], "C", 1, "**/.env* outranks Tier B src/ prefix"),
    (["src/.env.local"], "D", 0, "**/.env* accepts D for src/.env.local"),
    (["migrations/.env"], "C", 1, "**/.env* outranks Tier C migrations/ prefix"),
    (["migrations/.env"], "D", 0, "**/.env* accepts D for migrations/.env"),
    (["docker/.env.prod"], "C", 1, "**/.env* floors nested .env.prod under unlisted directory at D"),
    (["docker/.env.prod"], "D", 0, "**/.env* accepts D for docker/.env.prod"),
    (["tests/fixtures/.env.test.ts"], "C", 1, "**/.env* outranks Tier A prefix and .test.ts suffix"),
    (["tests/fixtures/.env.test.ts"], "D", 0, "**/.env* accepts D when .test.ts suffix also matches"),
    (["tests/fixtures/my.env"], "A", 0, "**/.env* does not match basename that does not start with .env"),
    (["config/secrets.json"], "C", 1, "**/secrets.json exact basename floors nested path at D"),
    (["config/secrets.json"], "D", 0, "**/secrets.json accepts D for nested path"),
    (["config/secrets.json.bak"], "B", 0, "**/secrets.json does not match basename with trailing suffix"),
    ([".github/README.md"], "B", 1, "Tier A **/README.md never lowers Tier C .github/ floor"),
    ([".github/README.md"], "C", 0, "Tier A **/README.md preserves Tier C .github/ floor"),
    (["packages/app/README.md"], "A", 0, "Tier A **/README.md applies when no path or suffix rule matches"),
]

RECURSIVE_NULL_CASES = [
    (["tests/fixtures/.env\nprod"], "C", 1, "NUL mode rejects nested newline-in-filename bypass of **/.env*"),
    (["tests/fixtures/.env\nprod"], "D", 0, "NUL mode accepts D for nested newline .env filename"),
    (["migrations/.env\"quote"], "C", 1, "NUL mode rejects nested quote-in-filename bypass of **/.env*"),
    (["src/.env\u2028sep"], "C", 1, "NUL mode rejects nested U+2028 bypass of **/.env*"),
    (["docs/a\n/.env"], "C", 1, "NUL mode catches .env under directory name containing newline"),
    (["docs/a\nsrc/.env.local"], "C", 1, "NUL mode catches nested .env.local after newline directory segment"),
    (["tests/fixtures/.env\nprod.test.ts"], "C", 1, "NUL mode **/.env* beats .test.ts suffix with newline in name"),
    (["docs/a\nsrc/engine/projection.ts"], "A", 0, "NUL mode preserves docs/ match for non-env newline filename"),
]

TEMPLATE_MAP_CASES = [
    ([".env"], "C", 1, ".github/cstack/tier-map.json floors root .env at D"),
    ([".env.local"], "D", 0, ".github/cstack/tier-map.json accepts D for root .env.local"),
    (["tests/fixtures/.env"], "C", 1, ".github/cstack/tier-map.json floors tests/fixtures/.env at D"),
    (["src/.env.local"], "C", 1, ".github/cstack/tier-map.json floors src/.env.local at D"),
    (["migrations/.env"], "C", 1, ".github/cstack/tier-map.json floors migrations/.env at D"),
    (["docker/.env.prod"], "D", 0, ".github/cstack/tier-map.json accepts D for docker/.env.prod"),
    (["docs/guide.md"], "A", 0, ".github/cstack/tier-map.json keeps docs/ at A"),
    (["src/app.ts"], "B", 0, ".github/cstack/tier-map.json keeps src/ at B"),
    ([".github/cstack/tier-map.json"], "B", 1, ".github/cstack/tier-map.json floors .github/ at C"),
    ([".github/cstack/tier-map.json"], "C", 0, ".github/cstack/tier-map.json accepts C for .github/"),
    (["src/my.env"], "C", 1, ".github/cstack/tier-map.json preserves D suffix for src/my.env"),
    (["src/my.env"], "D", 0, ".github/cstack/tier-map.json accepts D for src/my.env suffix"),
    (["src/server/auth.ts"], "B", 1, ".github/cstack/tier-map.json floors src/server/auth.ts at C"),
    (["src/server/auth.ts"], "C", 0, ".github/cstack/tier-map.json accepts C for src/server/auth.ts"),
    (["src/server/securityMiddleware.ts"], "B", 1, ".github/cstack/tier-map.json floors src/server/securityMiddleware.ts at C"),
    (["src/server/securityMiddleware.ts"], "C", 0, ".github/cstack/tier-map.json accepts C for src/server/securityMiddleware.ts"),
    (["src/server/db.ts"], "B", 1, ".github/cstack/tier-map.json floors src/server/db.ts at C"),
    (["src/server/db.ts"], "C", 0, ".github/cstack/tier-map.json accepts C for src/server/db.ts"),
    (["src/shared/urlSafety.ts"], "B", 1, ".github/cstack/tier-map.json floors src/shared/urlSafety.ts at C"),
    (["src/shared/urlSafety.ts"], "C", 0, ".github/cstack/tier-map.json accepts C for src/shared/urlSafety.ts"),
    (["src/server/urlImporter.ts"], "B", 1, ".github/cstack/tier-map.json floors src/server/urlImporter.ts at C"),
    (["src/server/urlImporter.ts"], "C", 0, ".github/cstack/tier-map.json accepts C for src/server/urlImporter.ts"),
    (["Dockerfile"], "B", 1, ".github/cstack/tier-map.json floors Dockerfile at C"),
    (["Dockerfile"], "C", 0, ".github/cstack/tier-map.json accepts C for Dockerfile"),
    (["railway.json"], "B", 1, ".github/cstack/tier-map.json floors railway.json at C"),
    (["railway.json"], "C", 0, ".github/cstack/tier-map.json accepts C for railway.json"),
    (["package.json"], "B", 1, ".github/cstack/tier-map.json preserves C floor for package.json"),
    (["package.json"], "C", 0, ".github/cstack/tier-map.json accepts C for package.json"),
    (["package-lock.json"], "B", 1, ".github/cstack/tier-map.json preserves C floor for package-lock.json"),
    (["package-lock.json"], "C", 0, ".github/cstack/tier-map.json accepts C for package-lock.json"),
    (["scripts/verify-runtime.ts"], "A", 1, ".github/cstack/tier-map.json floors scripts/ at B"),
    (["scripts/verify-runtime.ts"], "B", 0, ".github/cstack/tier-map.json accepts B for scripts/"),
    (["scripts/.env"], "C", 1, ".github/cstack/tier-map.json keeps scripts/.env floored at D"),
    (["scripts/.env"], "D", 0, ".github/cstack/tier-map.json accepts D for scripts/.env"),
]

REMOVED_DEAD_PATHS = [
    "pnpm-lock.yaml",
    "bun.lock",
    "migrations/",
    "prisma/migrations/",
    "drizzle/",
]

PRECEDENCE_CASES = [
    ([".env.example"], "A", 0, "exact rule beats equal-stem higher-tier glob_prefix via len(pattern)+1"),
    ([".env.example.secret"], "C", 1, "glob_prefix still floors longer matching path at D"),
    ([".env.example.secret"], "D", 0, "glob_prefix accepts D for longer matching path"),
    (["config.local"], "B", 1, "higher-tier exact rule beats equal-stem lower-tier glob_prefix"),
    (["config.local"], "C", 0, "higher-tier exact rule accepts matching tier C"),
    (["config.local.json"], "A", 0, "lower-tier glob_prefix matches longer path"),
]

INVALID_RECURSIVE_PATTERNS = [
    ("**/", "empty recursive basename pattern rejected"),
    ("**/*", "wildcard-only recursive basename pattern rejected"),
    ("**/*.pem", "leading wildcard recursive pattern rejected"),
    ("**/sub/.env*", "multi-segment recursive pattern rejected"),
    ("**/secrets/", "recursive directory pattern rejected"),
    ("**/.env*local*", "multiple wildcards in recursive pattern rejected"),
]


def run(files, declared, null=False, tier_map=None, map_path=None):
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        if map_path is None:
            map_path = d / "map.json"
            map_path.write_text(json.dumps(MAP if tier_map is None else tier_map))
        if null:
            (d / "files.txt").write_bytes(b"".join(f.encode("utf-8") + b"\0" for f in files))
        else:
            (d / "files.txt").write_text("\n".join(files), encoding="utf-8")
        cmd = [sys.executable, str(SCRIPT), "--map", str(map_path),
               "--files", str(d / "files.txt"), "--declared", declared]
        if null:
            cmd.append("--null")
        return subprocess.run(cmd, capture_output=True, text=True)


def main():
    failures = 0
    suites = [
        (CASES, False, MAP, None),
        (NULL_CASES, True, MAP, None),
        (RECURSIVE_CASES, False, RECURSIVE_MAP, None),
        (RECURSIVE_NULL_CASES, True, RECURSIVE_MAP, None),
        (TEMPLATE_MAP_CASES, False, None, TEMPLATE_MAP),
        (PRECEDENCE_CASES, False, PRECEDENCE_MAP, None),
    ]
    total = (
        sum(len(cases) for cases, _, _, _ in suites)
        + len(INVALID_RECURSIVE_PATTERNS)
        + len(REMOVED_DEAD_PATHS)
    )
    for cases, null, tier_map, map_path in suites:
        for files, declared, expected, why in cases:
            got = run(files, declared, null=null, tier_map=tier_map, map_path=map_path)
            if got.returncode != expected:
                failures += 1
                print(f"FAIL {why}\n  files={files} declared={declared!r}\n"
                      f"  expected {expected}, got {got.returncode}\n"
                      f"  stdout: {got.stdout.strip()}\n  stderr: {got.stderr.strip()}")
    for bad_pattern, why in INVALID_RECURSIVE_PATTERNS:
        bad_map = {"version": 1, "default": "C", "paths": {"D": [bad_pattern]}}
        got = run(["a.txt"], "D", tier_map=bad_map)
        if got.returncode != 2:
            failures += 1
            print(f"FAIL {why}\n  pattern={bad_pattern!r}\n"
                  f"  expected 2, got {got.returncode}\n"
                  f"  stdout: {got.stdout.strip()}\n  stderr: {got.stderr.strip()}")
    template_data = json.loads(TEMPLATE_MAP.read_text(encoding="utf-8"))
    listed_paths = {
        p
        for entries in template_data.get("paths", {}).values()
        for p in (entries if isinstance(entries, list) else [entries])
    }
    for dead_path in REMOVED_DEAD_PATHS:
        if dead_path in listed_paths:
            failures += 1
            print(f"FAIL dead template path still present in tier-map.json: {dead_path!r}")
    print(f"{total - failures}/{total} cases pass")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
