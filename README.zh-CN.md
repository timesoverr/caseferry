# Caseferry

[在线体验](https://timesoverr.github.io/caseferry/) · [下载离线版](https://github.com/timesoverr/caseferry/releases/latest)

**调换两份测试报告的顺序，会不会让失败看起来像通过？**

[English](README.md) · [接入 GitHub Actions 和 GitLab](docs/integrations.md) · [兼容性实测和复现脚本](docs/compatibility.md)

同一个结账测试在 Chromium 通过，在 Firefox 失败。如果报表按名称合并、只显示第一次出现的结果，先读 Chromium 就有可能看不到 Firefox 的失败。Caseferry 在上传前定位冲突，标出文件和行号，并生成保留各条记录的独立 XML 副本。

![三份模拟报告里的漏报风险](docs/sample-zh.png)

## 一分钟试用

拿到独立工具包后，双击 `caseferry.html`。页面自动选择中英文，可在右上角切换。无需启动服务器，分析在当前标签页中进行。

1. 打开示例第一组 `applies_discount`，看清哪一条被保留、哪一条被忽略。
2. 点“移至首位，验证结果变化”。Firefox 提到最前面，原始失败或错误总数仍为 4，可能被忽略的数量从 3 变成 1。一次换序也可能影响其他组。
3. 导出 `normalized.xml` 并重新打开。共 18 条记录，4 条失败或错误，重名组为零。原始消息、日志没有写进副本，请保留原始文件。

从源码运行需要 Node.js 20 或以上版本和 npm。

```sh
npm ci
npm run build
node dist/caseferry.cjs --fail-on never examples
```

生成的 `dist/caseferry.html` 和 `dist/caseferry.cjs` 可分别使用。前者只需浏览器，后者只需 Node.js。

## 本地命令

GitHub Actions 也可以直接使用。将 [action/](action/) 里的两个文件复制到仓库的 `.github/actions/caseferry/`，在检出代码并运行测试后加入下面的步骤。运行环境需要 Bash 和 Node.js 20 或更高版本，无需安装 npm 包或提供令牌。

```yaml
- uses: ./.github/actions/caseferry
  if: always()
  with:
    reports: reports/
    fail-on: order
```

下面是安装依赖后，在源码目录运行的命令。

```sh
node bin/caseferry.js --fail-on order reports/
node bin/caseferry.js --format markdown --output summary.md reports/
node bin/caseferry.js --key name --fail-on never --write review reports/
```

命令行按参数顺序读取。目录递归选择 XML 文件，按相对路径排序。同一个物理文件只读一次。输出文件或目录必须是新路径。网页使用屏幕上显示的顺序，可通过箭头调整。同名来源可能带有 `2/` 这样的编号。

| `--fail-on` 选项 | 触发退出码 1 的条件 |
| --- | --- |
| `hidden`（默认） | 同一组首条之后出现失败或错误，或任一记录中止、状态未知 |
| `order` | 只要调换文件顺序，就有可能改变某组首条记录是否失败 |
| `collision` | 出现任意重名 |
| `failure` | 原始记录中出现失败或错误 |
| `warning` | 存在解析警告，例如总数不符或空报告 |
| `never` | 仅查看，不因策略返回 1 |

退出码 0 表示当前检查通过，2 表示输入、输出或命令错误。**务必保留原始测试命令的退出码。** 即使测试失败，若没有重名，默认检查也可能通过。只要检查顺利完成，策略返回 1 时同样会写入指定的新目录。

## 怎样看结果

默认按照 `classname + name` 精确匹配，也可选择只按 `name` 比较。第一条被保留，后续记录视为被忽略。GitLab [文档](https://docs.gitlab.com/ci/testing/unit_test_reports/)提到了重名问题，具体平台的标识规则、文件顺序和版本都可能影响表现，请将结果当作风险模拟。

- `hidden` 是首条之后所有失败或错误的记录数。`masked` 是首条没有失败或错误、后续却有失败或错误的组数。
- `sensitive` 是调换文件顺序能改变首条成败状态的组数。每个文件中只有该组的第一条可能胜出。工具找出成败状态不同的另一份文件，让你验证。一个文件内部的顺序保持不变。
- `--format json` 保留每条记录的来源与行号等元数据，`markdown` 适合在 CI 中查看，文本摘要只列有限条目。

## 副本和范围

`--write` 在新目录中生成 `normalized.xml` 和 `mapping.json`。副本把用例放进一个测试套件，对重名用例追加序号，将中止映射为跳过、未知映射为错误。映射表保留原始状态和对应关系。名称可能随文件顺序变化，长期历史对比建议从测试框架端生成稳定名称。

导出会省略故障消息和日志，但测试名、套件名、路径仍可能包含隐私。分享前请检查导出内容。反馈问题时请提供合成示例。

仅支持 UTF-8 XML 1.0，根元素为 `testsuite` 或 `testsuites`，拒绝 DTD。最多 256 个文件，每个小于 30 MB，合计小于 100 MB，最多 10 万条记录、128 层，展开后的记录元数据最多 1600 万个 UTF-16 代码单元。每份文件至多保留 1000 条警告。

[开源协议](LICENSE) · [贡献指南](CONTRIBUTING.md)
