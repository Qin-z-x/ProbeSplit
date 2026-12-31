"""Small public replication kit. Deterministic allow-list, no history or private reports."""

from __future__ import annotations

import argparse
import hashlib
import zipfile
from pathlib import Path

from probesplit.audit_input import VIA
from probesplit.board import require
from probesplit.cam_input import MASK_NAMES, NAMES
from tools.fab_samples import MEMBERS
from tools.ipc_samples import BASE, VARIANTS
from tools.native_cross import SETTINGS
from tools.pack_windows import FILES, ROOT

EXTRA = (
    "plan/audit.md",
    "tools/ipc_cli.cjs",
    "tools/check_ipc.cjs",
    "tools/check_ipc_edges.cjs",
    "tools/check_ipc_review.cjs",
    "tools/ipc_samples.py",
    "tools/ipc_variants.py",
    "tools/ipc_score.py",
    "tools/ipc_web.py",
    "tests/test_ipc.py",
    "evidence/ipc.json",
    "examples/ipc/origin.json",
    "examples/ipc/README.md",
    *(f"examples/ipc/{tag}.356a" for tag in BASE + VARIANTS),
    *(f"examples/ipc/{tag}-cam/{file}" for tag in VARIANTS for file in MEMBERS),
    *(
        f"examples/ipc/{tag}/{name}"
        for tag in VARIANTS
        for name in (
            tag + ".eprj3",
            "pcb/PCB1.epcb2",
            "sch/Schematic1/P1.esch2",
            "sch/Schematic1/Schematic1.ecfg",
        )
    ),
    "plan/motion.md",
    "evidence/motion.json",
    "tools/check_motion.cjs",
    "evidence/fab.json",
    "evidence/gaps.json",
    "examples/fab/origin.json",
    "examples/practice-cam/Gerber_BoardOutlineLayer.GKO",
    *(
        f"examples/fab/{v}-{key}/Gerber_BoardOutlineLayer.GKO"
        for v in ("140", "148")
        for key in SETTINGS
    ),
    *(f"examples/fab/140-{key}/{VIA}" for key in SETTINGS),
    "examples/fab/Pulse/Gerber_BoardOutlineLayer.GKO",
    f"examples/fab/Pulse/{VIA}",
    f"examples/fab/Practice/{VIA}",
    "tools/check_fab.cjs",
    "tools/fab_cli.cjs",
    "tools/read_bounded.cjs",
    "tools/fab_web.py",
    "tools/fab_samples.py",
    "tools/fab_score.py",
    "tools/check_gap.cjs",
    "tools/gap_cli.cjs",
    "tools/gap_score.py",
    "tests/test_fab.py",
    "tests/test_fab_page.py",
    "tests/test_gap.py",
    "tools/eight_web.py",
    "tools/pack_windows.py",
    "tools/eight_score.py",
    "tools/check_eight.cjs",
    "tests/test_eight.py",
    "tests/test_eight_page.py",
    "evidence/eight.json",
    "tools/zipopen_web.py",
    "tools/zipopen_score.py",
    "tools/zipopen_windows.py",
    "tools/zipopen_geometry.py",
    "tools/zipopen_policy.py",
    "tools/check_open_worker.cjs",
    "tools/check_zipopen.cjs",
    "tests/test_zipopen.py",
    "tests/test_zipopen_page.py",
    "evidence/zipopen.json",
    "tools/contact_geometry.py",
    "tools/contact_score.py",
    "tools/contact_web.py",
    "tools/contact_samples.py",
    "tools/check_contact.cjs",
    "tools/check_contact_worker.cjs",
    "tools/check_contact_edges.cjs",
    "tools/check_touch.cjs",
    "tools/check_touch_edges.cjs",
    "tools/touch_score.py",
    "tests/test_touch.py",
    "evidence/touch.json",
    "tools/check_bench.cjs",
    "tests/test_bench.py",
    "plan/blind-protocol.md",
    "plan/native-lab.md",
    "examples/ps1-routing.json",
    "examples/blind/origin.json",
    *(f"examples/blind/B{n:02}.zip" for n in range(1, 45)),
    "evidence/blind-readings.json",
    "evidence/blind.json",
    "tools/native_pairs.py",
    "tools/native_blind.py",
    "tools/blind_cam.py",
    "tools/blind_crosscheck.py",
    "tools/blind_evidence.py",
    "tools/blind_policy.py",
    "tools/blind_score.py",
    "tools/blind_web.py",
    "tools/check_blind.cjs",
    *(
        f"tools/blind/{key}"
        for key in [
            "bench.js",
            "strategy.js",
            "inspect.js",
            "plot.js",
            "page.html",
            "style.css",
            "view.js",
        ]
    ),
    "tests/test_blind.py",
    "evidence/contact.json",
    "tests/test_contact.py",
    "tests/test_contact_page.py",
    "examples/contact/masks.json",
    *(
        f"examples/contact/{v}-{key}/{name}"
        for v in ("140", "148")
        for key in SETTINGS
        for name in MASK_NAMES
    ),
    *(
        f"examples/{folder}/{name}"
        for folder in ("practice-cam", "cam/pulse")
        for name in MASK_NAMES
    ),
    "evidence/netcheck.json",
    "tools/netcheck_score.py",
    "tools/netcheck_web.py",
    "tools/check_netcheck.cjs",
    "tests/shapes.py",
    "tests/test_netcheck.py",
    "tests/test_netcheck_cli.py",
    "tests/test_netcheck_page.py",
    "examples/cross/origin.json",
    "examples/client148/origin.json",
    "examples/client148/board.json",
    *(f"examples/client148/{case}/{VIA}" for case in SETTINGS),
    "evidence/client-148.json",
    "evidence/cross.json",
    "examples/pulse-ground.json",
    "examples/practice.json",
    "tools/__init__.py",
    "tools/three.py",
    "tools/extension.py",
    "tools/check_extension.py",
    "tools/check_extension.cjs",
    *(f"docs/eda-{k}.jpg" for k in ("menu", "open", "branch", "swap")),
    "tests/test_extension.py",
    *(
        f"extension/{name}"
        for name in (
            "entry.js",
            "host.js",
            "core.js",
            "job.js",
            "ui.js",
            "extension.json",
            "window.html",
            "window.css",
            "logo.png",
            "README.md",
        )
    ),
    "tests/test_three.py",
    "tools/native_cases.py",
    "tools/native_sweep.py",
    "tools/native_cross.py",
    "tools/make_coupon.py",
    "tools/omission_cam.py",
    "tools/plot_regions.py",
    "tools/cross_score.py",
    "tools/compare_exports.py",
    "tools/motion_reference.py",
    "tools/cross_web.py",
    "tools/check_cross.cjs",
    "tests/__init__.py",
    "tests/test_audit.py",
    "tests/test_audit_page.py",
    "tests/test_compare_exports.py",
    "tests/test_motion.py",
    "tests/test_motion_cli.py",
    "tests/test_motion_page.py",
)
# Basic audit members. The extras above add e.g. board outlines and both mask layers.
SAMPLES = (
    *(f"cross/{case}" for case in SETTINGS),
    *(f"client148/{case}" for case in SETTINGS),
    "cam/pulse",
    "cam/pulse-ground",
    "practice-cam",
)
README = """# 断点罗盘 · 裸板复现包

先打开 docs/index.html，按「模拟一笔」复现 STAR、BAT 和 LOOP。也可用 Node.js 20+ 运行 node tools/three.cjs，或用已安装依赖的 Python 运行 python -m tools.three。三例通过显示 3/3 passed。
嘉立创 EDA 专业版用户可从「高级 → 扩展管理器」导入 docs/ProbeSplit.eext。详见 [扩展说明](extension/README.md)。
运行 python -m tools.check_extension 可在本地校验安装包与适配逻辑，不会启动或安装 EDA。

要认版，打开 docs/ipc.html。把 B1–A2 换成 B1–C1，看存档网表和待查铜图各自预期。再标记 A2 和 B1，看看是否漏掉差异。复核方法见 plan/ipc.md。

也可打开 docs/blind.html。在 B39 量完旧点六对，再读 A–F 和 F–G。点击判断后，试删一笔，看哪些解释重新成立。这 44 份公开样板只用于文件复算。详见 plan/blind.md。
已有专业版并想用自己的工程，可用 Windows 菜单 17。先保存、关闭可信的本地目录工程，确认允许在此环境打开。生成的本机页含板图，请保密。详见 plan/bench.md。

打开 docs/contact.html。在电池网上把接触直径从 0.30 换成 0.20 mm，再点「模拟复测」。若换到 J2 底面还是断，能否确认断线？再点「三次都断」和「模拟复测」做对照。详见 plan/contact.md 和 plan/touch.md。
打开 docs/open.html。从 K02 读三笔，放大铜图看断口，再改第二笔。也可直接在浏览器读自己的双层制版包，详见 plan/open.md。
打开 docs/inspect.html。K04 有一对 A2 和 B2 应通却断，A2 和 B1 应断却通。
点“环路缺口”再点“定位”，对照 K05 与 K01。点“改网名”，先查本包，再和 K01 比。
单独一个 HTML 即可断网使用，还可以直接选择自己的双层制版 ZIP。支持范围见 plan/fab.md。
点“555 间距”，试范围外第一对，再把 200 改为 250 µm。见 plan/gaps.md。
打开 docs/eight.html，猜一猜把最近的一对换为第九对，发现次数怎么变。再试第九笔，见 plan/eight.md。

另可打开 docs/check.html，点 A2 和 B2，再点 A2 和 B1。选择 K05，检查环路上的缺口。
网页已内嵌八份样本，断网也能操作。打开 docs/case.html 读图解。若想用自己的快照与双层制版 ZIP，在 Windows x64 上
可按 plan/windows.md 准备环境，然后用菜单 8。本包没有捆绑原厂编辑器、Python 或第三方依赖。

## 从文件复算

在包根目录、已获准使用的 Python 3.11+ 环境中，安装 pyproject.toml 指定依赖后运行。

```sh
python -m pip install .
python -m probesplit audit examples/splitlab.json examples/cross/K04 --html K04.html
python -m tools.cross_score
python -m tools.compare_exports
python -m probesplit netcheck examples/splitlab.json --html MySheet.html
python -m probesplit netcheck examples/splitlab.json --one-error --omit 3
python -m tools.netcheck_score
python -m probesplit motion examples/splitlab.json -n LINK --access same --html Workbench.html
python -m unittest tests.test_audit tests.test_audit_page tests.test_compare_exports tests.test_motion tests.test_motion_cli tests.test_motion_page
python -m unittest tests.test_netcheck tests.test_netcheck_cli tests.test_netcheck_page
python -m unittest tests.test_fab tests.test_fab_page tests.test_gap
python -m unittest tests.test_eight tests.test_eight_page
python -m unittest tests.test_zipopen tests.test_zipopen_page
python -m unittest tests.test_contact tests.test_contact_page tests.test_touch
python -m unittest tests.test_bench tests.test_blind
python -m tools.blind_score
python -m unittest tests.test_ipc
```

K04 检出 3 对应通未通和 3 对意外连通，退出码应为 1。K01 对照样本返回 0。输入不支持或失败返回 2。
可选 Node.js 用于网页互验，在本目录运行 `python -c "from tools.cross_web import verify;print(verify(True))"`。
两版各含八份样本。配套板框、过孔分表和完整来源索引在 examples/fab 等目录。复现方法、分组枚举口径和来源在 [实验笔记](plan/audit.md)。
IPC 页面和独立几何复算需新版 Node.js，可执行 python -m tools.ipc_web。包含原版、换线、改名和分成两对的可编辑样板。
有新版 Node.js 可执行 `node tools/check_fab.cjs --page`，再用 `python -m tools.fab_web` 交叉核对 18 份导出的 5,196 对端点。
同层间距可运行 `node tools/check_gap.cjs --page` 与 `python -m tools.gap_score`。105 条模拟直线均为在内存副本上单独加入，未实测。
八对挑战可运行 `node tools/check_eight.cjs --page` 与 `python -m tools.eight_web`。更换条件时重用同样八对。
用 python -m tools.zipopen_web 从文件重算开路表，交叉检查直线区间、孔环、测量顺序与副本缺铜。
用 python -m tools.contact_web 复算 18 份导出的焊盘、开窗、圆孔与长槽，再按四种板面条件核对可辨组和全部测量路径。
用 python -m tools.touch_score 重算 1,000 套测量流程，逐笔比对铜路与接触解释，检查 4,598 个状态的保存与续测。需要 Node.js。
用 python -m tools.blind_web 核对盲测页面的 44 份样板、四种板面、测量建议和删行对照。需要 Node.js。
打开 docs/netcheck.html，从 K04 读取九笔。试删第 3 笔，再切换到 23 笔表。Windows 菜单 11、12 分别对应示例和本机板。
若装有 Node.js，可运行 python -m tools.netcheck_web，重算两张测量表、检查删行反例和网页读数。详见 [九笔推导](plan/netcheck.md)。
打开 `docs/move.html` 可比较读数和落针。可选 `node tools/check_motion.cjs --page` 执行附带页面的路径互验。
复现包只带上述实验需要的测试和数据。21 个模型的完整数据生成脚本位于主仓库。包内样本含故意的断线、短接，不可用于生产。

文件分析没有测量真实工件，不能证明制造合格。个人报告含网名和布局，请按权限保管。
如要交流，建议只发样本编号、实际点过的端点对及读数。不要提交自己的制版文件或联系方式。

ProbeSplit · AI 辅助开发与文档整理 · #嘉立创EDA AI生态热身赛
"""


def snapshot():
    names = (*FILES, *EXTRA, *(f"examples/{p}/{n}" for p in SAMPLES for n in NAMES))
    data = {}
    for name in names:
        path = ROOT / name
        require(
            name not in data and path.resolve() == path and path.is_file(),
            f"无法核对复现包文件 {name}",
        )
        raw = path.read_bytes()
        if not name.startswith("examples/") and not name.endswith(
            (".cmd", ".png", ".eext", ".jpg")
        ):
            raw = raw.replace(b"\r\n", b"\n")
        if name.endswith(".cmd"):
            raw = raw.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        data[name] = raw
    data["README.md"] = README.encode()
    data["pyproject.toml"] = (ROOT / "pyproject.toml").read_text("utf8").encode()
    data["MANIFEST.sha256"] = "".join(
        f"{hashlib.sha256(v).hexdigest()}  {k}\n" for k, v in sorted(data.items())
    ).encode()
    return data


def build(path: Path):
    require(path.suffix.lower() == ".zip", "请使用 .zip 后缀")
    data = snapshot()
    with zipfile.ZipFile(path, "x") as pack:
        for key, value in sorted(data.items()):
            info = zipfile.ZipInfo(key)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            pack.writestr(info, value, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    return check(path, data)


def check(path, expected=None):
    expected = expected or snapshot()
    with zipfile.ZipFile(path) as pack:
        require(
            sorted(expected) == pack.namelist()
            and all(pack.read(k) == v for k, v in expected.items()),
            "九焊盘复现包与当前源文件不同",
        )
    return hashlib.sha256(path.read_bytes()).hexdigest()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("out", type=Path)
    args = ap.parse_args()
    print(build(args.out))
