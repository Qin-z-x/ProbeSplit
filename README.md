# 断点罗盘 ProbeSplit

**一块裸板，四个焊盘，六种两两通断测法。为什么全测完了，仍然分不清一段主干和一个过孔？**

在双层 PCB 上，走线开路和过孔失联可能产生相同的导通读数。ProbeSplit 想帮小批量打样、来料复核与实验教学回答三个问题。

1. 下一次，两支表笔该放在哪？
2. 哪些故障凭现有测点永远分不开？
3. 下个版本增加哪个测试点，能消除多少歧义？

工具生态赛道 · [嘉立创 EDA AI 驱动硬件开发工具生态热身赛](https://oshwhub.com/activities/ai-hardware-tool-ecosystem)

#嘉立创EDA AI生态热身赛

**[直接试用](https://qin-z-x.github.io/ProbeSplit/)** · [本地导入自己的板子](plan/survey.md) · [怎样分辨主干和过孔](plan/workbench.md)

## 当前状态

2026-12-26 启动开发。[立项目标](plan/proposal.md) · [验收约定](plan/acceptance.md) · [一键复验](plan/verification.md) · [工程读取说明](plan/capture.md)

已实现工程导出、诊断、改版回读和[交互诊断台](plan/workbench.md)。使用 Python 3.11 或更高版本，在仓库根目录运行下面的命令。Windows 可将 python 换成 py -3.13。

也可以从一个 .eprj3 文件直接做[整板检查](plan/survey.md)，或用[原厂铜层与飞针表逐位复算](plan/cam.md)。

```sh
python -m pip install .
python -m probesplit inspect examples/pulse.json
python -m probesplit desktop
python -m tools.demo out/demo.html
python -m unittest discover -v
```

预期看到 57 个逻辑引脚、60 个物理焊盘、201 段走线和 17 个过孔。打开 out/demo.html，点击“运行”即可演练。也可直接用下面的命令复现最初的问题。

```sh
python -m probesplit diagnose examples/pulse.json -n BAT --sites examples/bat.sites.json --read C2.1 J2.1 open --read U1.3 JP1.1 open
```

预期只剩 T / V 两个候选。查看[六位指纹、回放操作、求解原理与边界](plan/solver.md)、[测点改版与独立核对](plan/revision.md)、[自绘双层样板与四个真实缺铜副本试验](plan/coupon.md)。

- 通过嘉立创 EDA 专业版 CLI 在本地工程副本上读出图元和连通数据。交叉检查原理图、焊盘与布线快照。
- 从分层连接图建立单开路故障指纹。用独立连通性重算核对，按已有证据推荐测量。
- 提供离线交互板图、诊断记录和测试点改版实证。所有位置和度量都要能回到实际输入。
- 仅讨论无元件、断电、无外部路径的裸板。仿真、EDA 重开检查和实物测量分别记录。不得用软件推断替代生产测试或安全检查。

开发过程使用 AI 辅助。核心工具在本地确定性运行，无模型服务依赖。作者署名为秦子轩。原创程序采用 [MIT](LICENSE) 许可证。嘉立创 EDA 客户端、商业器件库和第三方依赖不随源码分发。
