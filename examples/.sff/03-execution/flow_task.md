# 示例 FlowTask 文件

这是 FlowTask Guardian 插件使用的示例 FlowTask 文件。

## 任务说明

本阶段为执行阶段，需要完成以下节点：

- 3.1 环境准备
- 3.2 浏览器验证
- 3.3 数据迁移

## 当前状态

<!-- FLOWTASK_STATE_BEGIN
{
  "schema": "flowtask.state.v1",
  "status": "in_progress",
  "current_node": "3.2-browser-verification",
  "completed_nodes": ["3.1-environment-setup"],
  "blocked": false,
  "completion_signal": null
}
FLOWTASK_STATE_END -->

## 完成条件

所有节点完成并通过审核后，更新 `FLOWTASK_STATE` 为 `completed`。
