# -*- coding: utf-8 -*-
"""下载前端 vendor 资源到 web/vendor/，由内嵌服务以 /vendor/ 路径提供给界面。

用法: python tools/fetch-vendor.py
只提取需要的文件，不落盘整包，也不读入上下文。
升级 Vditor 或 SheetJS 版本时改下面的 ver，重新跑一遍即可。

- sheetjs：xlsx.mini.min.js（仅用于 .xlsx 只读预览）
- vditor：dist 下的编辑器运行时；mermaid / graphviz / mathjax / echarts /
  markmap / abcjs / plantuml / wavedrom / smiles 这些可选渲染库不下载。
"""
import io
import json
import os
import sys
import tarfile
import urllib.request

BASE = "https://registry.npmmirror.com/"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VENDOR = os.path.join(ROOT, "web", "vendor")

PKGS = [
    {
        "pkg": "xlsx",
        "ver": "0.18.5",
        "dest": "sheetjs",
        # tar 内路径 -> 本地路径
        "files": {"package/dist/xlsx.mini.min.js": "xlsx.mini.min.js"},
    },
    {
        "pkg": "vditor",
        "ver": "4.0.1",
        "dest": "vditor",
        # tar 内目录前缀（package/ 会去掉，直接落成 dist/...）
        "dirs": ["package/dist/css", "package/dist/js/lute", "package/dist/js/i18n",
                 "package/dist/js/icons", "package/dist/js/katex",
                 "package/dist/js/highlight.js", "package/dist/images"],
        "files": {"package/dist/index.css": "dist/index.css",
                  "package/dist/index.min.js": "dist/index.min.js"},
    },
]


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "curl/8"})
    return urllib.request.urlopen(req, timeout=600).read()


def main():
    for spec in PKGS:
        pkg, ver, dest = spec["pkg"], spec["ver"], spec["dest"]
        out = os.path.join(VENDOR, dest)
        meta = json.loads(fetch(BASE + pkg + "/" + ver))
        tf = tarfile.open(fileobj=io.BytesIO(fetch(meta["dist"]["tarball"])), mode="r:gz")
        members = {m.name: m for m in tf.getmembers() if m.isfile()}
        lines = []

        for src, rel in spec.get("files", {}).items():
            if src not in members:
                print("SKIP missing:", pkg, src)
                continue
            data = tf.extractfile(members[src]).read()
            dst = os.path.join(out, rel.replace("/", os.sep))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with open(dst, "wb") as f:
                f.write(data)
            print("ok %-34s %9d  <- %s@%s" % (rel, len(data), pkg, ver))
            lines.append("%s\t%s@%s\t%s" % (rel, pkg, ver, src))

        total, count = 0, 0
        for prefix in spec.get("dirs", []):
            edge = prefix.rstrip("/") + "/"
            for name in sorted(members):
                if not name.startswith(edge):
                    continue
                rel = name[len("package/"):]
                data = tf.extractfile(members[name]).read()
                dst = os.path.join(out, rel.replace("/", os.sep))
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                with open(dst, "wb") as f:
                    f.write(data)
                total += len(data)
                count += 1
                lines.append("%s\t%s@%s\t%s" % (rel, pkg, ver, name))
        if count:
            print("ok %-34s %9d  (%d files)  <- %s@%s"
                  % ("<dirs>", total, count, pkg, ver))

        os.makedirs(out, exist_ok=True)
        with open(os.path.join(out, "VERSION.txt"), "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
    print("done.")
    return 0


if __name__ == "__main__":
    sys.exit(main())