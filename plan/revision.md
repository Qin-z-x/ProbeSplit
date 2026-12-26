# 把可区分性写回工程

## 离线复算

以下所有命令均使用同一组指定的故障位置。已有快照可直接运行，不需要登录。

```sh
python -m probesplit plan examples/pulse.json -n BAT --sites examples/bat.sites.json
python -m probesplit plan examples/pulse.json -n BAT --sites examples/bat.sites.json --side bottom
python -m probesplit compare examples/pulse.json examples/pulse-ps1.json -n BAT --sites examples/bat.sites.json
python -m probesplit benchmark examples/pulse-ps1.json -n BAT --sites examples/bat.sites.json --copper
```

1. 原版四端点，采样 30 个位置，6 个通过几何筛选，3 个有正收益。排序首位为顶层 (11.402009, 19.024414) mm，建议增加圆形 PS1。
2. 限定底层后有两个位置通过几何筛选，但都不能分开 T 与 V。此时建议保留原版。
3. 比较新旧导出，60 个原焊盘全部保留，6 种原测量的读数指纹不变。新增 @PS1 后，七种指定假设中 21 对全部可分。
4. 独立删边与铜几何均通过。新版固定顺序、跳过无信息项的固定顺序、动态测量平均分别需要 3.5714、3、2.8571 次，最坏分别为 4、4、3 次。这里三者都要区分七组。旧版只需分出六组，不能把两版测量次数直接作同目标的速度比较。

## 实际改版与限制

```sh
python -m probesplit eco path/to/Board/Board.eprj3 --net LINK --cli path/to/lceda-pro.exe --scratch work --dest out/eco
```

先用 capture 读取基线。只在工程目录以外新建的副本操作。命令可能需要数分钟。没有正收益不写入。执行失败时可检查副本，只有完整核验通过才会生成 verified.json。换个目录重试，勿覆盖输入。生成物包含工程、修改前后的快照、改版方案、Gerber 和回读证据，可能含有设计或器件资料，请按工程权限使用。

### 已保存，但重开时中断

如果副本中可能已经有新焊盘，不要再次执行写入。保留原来的参数和两个工程，另选一个新目录，加上 `--verify-existing` 和已保存的改版路径。以下命令对应 README 的 LINK 样板。

```sh
python -m probesplit eco examples/SplitLab/SplitLab.eprj3 -n LINK --verify-existing out/eco/board/SplitLab/SplitLab.eprj3 --dest out/recheck --scratch out/temp
```

这条命令分别复制原版和改版，重读两者并按原参数重新计算选点。它不会执行建焊盘脚本。成功时报告有 `operation=read_only_recheck`，另记两个输入的文件摘要。若实际未写入、落盘不完整、几何或设计规则不符，复查应失败。不要用失败目录当作通过证据。命令运行过程中请避免编辑原版或改版工程。

### 设计约束和回读依据

- 只在原线上的离散位置采样。圆焊盘直径默认 0.8 mm，距异网铜、原有焊盘和过孔至少 0.25 mm，板边净距 0.5 mm，采样间距上限 0.5 mm。避开分叉和故障截面，不能跨接另一块铜。阻焊预设每侧扩 0.05 mm。实际以工艺要求、原厂 DRC 和机械可达性复核为准。
- 每个备选点提供一列新的通断信息。它与任一已有测点的指纹足以区分新拆开的故障对。对原先同组的两种故障，换用另一个原测点只相当于各自异或同一位，不改变可分性。多点收益因此按拆开的故障对取并集，不能相加。
- 默认选一个点。支持 --budget 1 至 4，--side top、bottom 或 both，--diameter、--clearance、--edge、--pitch。每种区分能力先取余量最高的代表点，小于等于 24 个代表点时枚举可兼容子集，否则做贪心边际增益选取。精确性只针对所列代表点，不能保证连续空间的最优布局或夹具可制造。
- 经 PCB_PrimitivePad.create 写入 TEST 焊盘，保存、等待落盘、关闭会话、重开。EDA 会把焊盘下原有的长直线拆成两段。按网、层、线宽重新比较几何覆盖，再检查焊盘、过孔、网表、板框、DRC、飞线与原指纹。
- 首轮按负半径设置锡膏扩展，取整导致 Gerber 出现直径为零的闪绘，尽管 DRC 为 0。现采用充分负的扩展值，并独立检查目标坐标的铜层、阻焊层和锡膏层圆闪绘。检查限于本版无变换的 X45 绝对毫米输出。它不解释任意 Gerber 宏、极性叠加或整板开窗，不构成投产确认。

## 真实回读与反例

[本机 EDA 回读记录](../evidence/pulse-verified.json) · [原始快照](../examples/pulse.json) · [改版快照](../examples/pulse-ps1.json)

原生焊盘接口将中心量化到 0.1 mil，故与提案坐标允许小于 0.003 mm 的导出误差。制造数据在该位置有直径 0.8 mm 铜闪绘、0.9 mm 阻焊闪绘、无锡膏闪绘。两版 DRC、飞线均为 0。此处仅为设计软件导出，未制板。

PS1 到过孔 V 之间仍有一段铜。将 y = 19.8 mm 处的断线 T2 加入假设，改版后 T2 和 V 仍具有相同读数。此时八种假设中能区分的是 27/28 对。运行以下测试可证伪“加一个点后能唯一定位任意裂纹”。

```sh
python -m unittest tests.test_eco.EcoTests.test_near_via_crack_still_ambiguous
```
