import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


NATIVE_NAME = "research-wiki"


def files_under(paths):
    for path in paths:
        if path.is_file():
            yield path
        else:
            yield from (file for file in sorted(path.rglob("*"))
                        if file.is_file() and file.name != ".DS_Store"
                        and "__pycache__" not in file.parts)


def main():
    base = Path(__file__).resolve().parents[1]
    skill = base / "ima-research-wiki"
    version = json.loads((base / "package.json").read_text(encoding="utf-8"))["version"]
    dist = base / "dist"
    dist.mkdir(exist_ok=True)
    native_zip = dist / f"{NATIVE_NAME}-ima-copilot-{version}.zip"
    entry = (skill / "SKILL.md").read_text(encoding="utf-8")
    native, section, _ = entry.partition("## Codex 或有终端的 Agent")
    if not section:
        raise ValueError("无法从共享技能入口定位 ima Copilot 说明。")
    native = native.replace("\nname: ima-research-wiki\n", f"\nname: {NATIVE_NAME}\nversion: {version}\n", 1)
    native_dir = Path("skills") / NATIVE_NAME
    with ZipFile(native_zip, "w", ZIP_DEFLATED) as archive:
        archive.writestr((native_dir / "SKILL.md").as_posix(), native.rstrip() + "\n")
        for filename in ("research.md", "ima-native.md"):
            path = skill / "references" / filename
            archive.write(path, (native_dir / path.relative_to(skill)).as_posix())
        archive.write(base / "LICENSE", (native_dir / "LICENSE").as_posix())
    native_markdown = dist / f"{NATIVE_NAME}-ima-copilot-{version}.md"
    frontmatter, _, _ = native.removeprefix("---\n").partition("\n---\n")
    contents = "\n\n".join((skill / "references" / name).read_text(encoding="utf-8").strip()
                            for name in ("ima-native.md", "research.md"))
    native_markdown.write_text(f"---\n{frontmatter}\n---\n\n{contents}\n", encoding="utf-8")
    source_zip = dist / f"ima-research-wiki-source-{version}.zip"
    tracked = ("ima-research-wiki", "tests", "examples", "tools", ".github",
               "LICENSE", "README.md", "package.json", ".gitignore")
    with ZipFile(source_zip, "w", ZIP_DEFLATED) as archive:
        for file in files_under(base / name for name in tracked):
            member = str(Path(f"ima-research-wiki-{version}") / file.relative_to(base))
            archive.write(file, Path(member).as_posix())
    for path in (native_zip, source_zip):
        with ZipFile(path) as archive:
            failed = archive.testzip()
            if failed:
                raise ValueError(f"归档完整性检查失败：{failed}")
        print(path)
    print(native_markdown)


if __name__ == "__main__":
    main()
