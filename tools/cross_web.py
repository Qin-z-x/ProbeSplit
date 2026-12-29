"""Build or compare the public exercise. No EDA installation or external HTTP."""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

from probesplit.audit import audit
from probesplit.audit_input import read_export
from probesplit.audit_page import base_payload, render, scene
from probesplit.board import canonical, load, read_json, require
from tools.cross_score import DATA, PROOF, REFERENCE, ROOT
from tools.native_cross import SETTINGS

PAGE = ROOT / "docs/check.html"
TEXT = {
    "K01": ("完好对照", "36 对读数一致，顶底正片也没有超出文件舍入范围的变化。这里只核对了文件。"),
    "K02": ("竖线断了", "A2 下方的竖线留了 0.508 mm 的空隙。A2 到 B2、C2、D2 的三对连接一起消失。"),
    "K03": (
        "一根线搭了两张网",
        "B1 和 A2 相连。左上 3 个点分别与右侧 4 个点导通，一处搭桥改变 12 对读数。",
    ),
    "K04": (
        "A2 换了一条网",
        "A2 和 B2、C2、D2 断开，却连上了 A1、B1、C1。少三对，多三对，导通总数正好没变。",
    ),
    "K05": (
        "环路少了半边",
        "A3 到 B3 还能走上方那条路。即使把 36 对都测完，也看不出下方缺了铜。看一眼差异框。",
    ),
    "K06": (
        "三条网连成一组",
        "两根搭线把三张网连起来，原本需要隔离的 26 对端点全部导通。示例对只是线索。",
    ),
    "K07": (
        "隔着一层相遇",
        "新增的底层支线从顶层走线下方经过。交叉处没有过孔，铜图变了，焊盘的连接关系没变。",
    ),
    "K08": (
        "两座孤岛接到一起",
        "A2 和 B1 各自脱离原网，又彼此相连。五对该通未通，仅一对意外连通。",
    ),
}
LINKS = """
<section class="next" aria-label="复现与分享">
  <div>
    <h2>把题带回工位</h2>
    <p>八份制版文件来自嘉立创 EDA 专业版 4.1.140。练习板故意带错，请勿下单生产。</p>
    <div class="links">
      <a href="https://qin-z-x.github.io/ProbeSplit/ProbeSplit-lab.zip" download rel="noreferrer">在线下载样本与源码</a>
      <a href="check.html" download>离线保存此页</a>
      <a href="case.html">看图解与复算方法</a>
      <a href="inspect.html#K04">试读自己的制版 ZIP ↗</a>
      <a href="netcheck.html">核对这九个焊盘，最少测几笔？ ↗</a>
      <a href="move.html#T13">换两支表笔，试试少挪几次 ↗</a>
      <a href="index.html#lab-M17">再试单网断点题 ↗</a>
    </div>
  </div>
  <div>
    <h2>你先测了哪一对？</h2>
    <p>欢迎在原帖留言或提交一条复测记录。只需样本编号和你实际点过的端点，不要公开真实板图、姓名或联系方式。</p>
    <div class="links">
      <button id="copyChallenge" type="button">复制这道题</button>
      <button id="copyTrial" type="button">复制本次试用记录</button>
      <a href="https://github.com/Qin-z-x/ProbeSplit/issues/new?template=lab.md" rel="noreferrer" target="_blank">反馈复测结果 ↗</a>
    </div>
    <p id="copyStatus" role="status"></p>
    <textarea id="fallback" readonly hidden aria-label="可手工复制的文字"></textarea>
  </div>
</section>
<footer>ProbeSplit　·　AI 辅助开发与排版　·　#嘉立创EDA AI生态热身赛</footer>
"""


def payload():
    ref = load(REFERENCE)
    packet = base_payload(ref)
    proof = read_json(PROOF)
    packet["public"] = True
    packet["links"] = LINKS
    packet["abstract"] = proof["summary"]["abstract_enumeration"]
    for key in SETTINGS:
        art = read_export(DATA / key, ref)
        outcome = audit(ref, art)
        row = proof["samples"][key]
        require(
            outcome["counts"] == row["counts"]
            and outcome["findings"] == row["findings"]
            and outcome["verdict"] == row["verdict"],
            f"{key} 网页输入与实验证据不同",
        )
        packet["cases"][key] = {
            **scene(ref, art, outcome),
            "title": TEXT[key][0],
            "lesson": TEXT[key][1],
            "drc": row["drc_categories"],
            "ratlines": row["ratlines"],
        }
    return packet


def verify(with_node):
    data = payload()
    require(render(data) == PAGE.read_text("utf-8"), "整板核对互动页与保存的网页不同")
    if not with_node:
        return None
    child = subprocess.run(
        ["node", "tools/check_cross.cjs"],
        cwd=ROOT,
        check=True,
        timeout=60,
        input=canonical(data).encode(),
        stdout=subprocess.PIPE,
    )
    return json.loads(child.stdout)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("out", type=Path)
    args = ap.parse_args()
    with args.out.open("x", encoding="utf-8", newline="\n") as out:
        out.write(render(payload()))
    print("已生成整板互动题", args.out)
