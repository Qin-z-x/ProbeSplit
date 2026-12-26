# SplitLab · 可复现的原生双层试板

[SplitLab.eprj3](../examples/SplitLab/SplitLab.eprj3) 需要同目录的 pcb、sch 子目录。下载整个仓库即可。此样板没有外接器件、驱动或电源。为便于验证，单引脚符号、裸露圆形焊盘和原理图到 PCB 的映射全由[绘制脚本](../tools/make_coupon.py)建立。外形约 60.96 mm × 33.02 mm。

| 网络 | 本来的导体与测点 | 可以改动的条件 | 预期结果 |
|---|---|---|---|
| STAR | 左上 T 形，顶层 A1、B1、C1 | AB 断、AC 通 | 唯一候选 T03 位于 B1 臂 |
| LINK | 右侧，顶层 A2、B2 经主干和 V01 转到底层 C2、D2 | 先仅从底层寻点，再解除限制 | 两处原本等价。顶层插入 PS1 后 20/21 对变成 21/21 |
| LOOP | 左下同一层的上下两条并联路径，A3、B3 | 任一路开路 | 仍然导通，OK、T01、T02 同组，不能唯一宣告正常 |

## 离线命令

```sh
python -m probesplit diagnose examples/splitlab.json -n STAR --read A1.1 B1.1 open --read A1.1 C1.1 closed
python -m probesplit diagnose examples/splitlab.json -n LOOP --read A3.1 B3.1 closed
python -m probesplit plan examples/splitlab.json -n LINK --side bottom
python -m probesplit compare examples/splitlab.json examples/splitlab-ps1.json -n LINK
```

## 原厂复查

桌面客户端实测 4.1.140。先将 lceda-pro 程序加入本次终端的 PATH，或设置 JLCEDA_CLI。可用下面的命令单独生成试板，再用原始样板复测导出和改版。

```sh
python -m tools.make_coupon out/new/SplitLab
lceda-pro format validate --file out/new/SplitLab/pcb/PCB1.epcb2
lceda-pro format validate --file out/new/SplitLab/sch/Schematic1/P1.esch2
python -m probesplit capture examples/SplitLab/SplitLab.eprj3 --scratch out/work -o out/native.json
python -m probesplit eco examples/SplitLab/SplitLab.eprj3 --scratch out/work --dest out/revision -n LINK
```

原样板的 epcb2、esch2、ecfg 分别 0 错误、0 警告，跨文档引用提示均与 .eprj3 的 profile 核对。独立副本重开读取 9 个引脚、9 个焊盘、14 段走线和 1 个过孔。新增一个 TEST 点后变为 10 个焊盘、15 段走线。期望两版 DRC 和飞线均为 0。程序会比较线的几何覆盖而非直接要求段数相等。

新建工程会记录实际生成时间和文档版本，摘要会不同。回归测试比较已发布工程与快照的摘要，并逐行核对再生成的图元内容。修改输入或载入其他板时须重新导出。所有读数为仿真，未经实物加工、下针或电测。
