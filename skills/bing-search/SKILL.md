# Bing Search

通过网络搜索获取最新信息。使用 Bing 搜索引擎（cn.bing.com），国内无需翻墙即可访问。无需 API Key，零配置。

**适用场景：** 搜索最新新闻、技术文档、公司信息、产品介绍等所有需要联网获取实时信息的情况。

## 使用方法

执行以下命令进行搜索：

```bash
node <this_script_dir>/bing-search.js "<搜索关键词>"
```

支持多个关键词同时搜索（自动去重）：

```bash
node <this_script_dir>/bing-search.js "Elon Musk news" "马斯克 特斯拉"
```

返回 JSON 格式，结构如下：

```json
{
  "query": "搜索关键词",
  "results": [
    {
      "title": "标题",
      "url": "https://链接",
      "snippet": "摘要文字（最多200字符）"
    }
  ]
}
```

## 规则

1. 搜索后**必须引用来源 URL**，不能只引用域名
2. 优先展示相关度高、时效性好的结果
3. 对于中文查询，优先展示中文结果
4. 结果按 Bing 排序返回，无需重新排序
