# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: discover-novel-cover-flight.spec.ts >> discover → novel detail → downloaded local novel → reader flies the real cover snapshot
- Location: tests\e2e\discover-novel-cover-flight.spec.ts:576:1

# Error details

```
Error: 「整本下载到书架」必须能被真实指针点到（该点命中 path < svg.wenku-icon < span.app-tabbar-icon < button.app-tabbar-item.app-tabbar-item--unselected）；若命中的是 .app-tabbar-shell，说明详情面板又被底部 Dock 压住了

expect(received).toBe(expected) // Object.is equality

Expected: true
Received: false
```

# Page snapshot

```yaml
- generic [ref=e5]:
  - main [ref=e7]:
    - generic [ref=e8]:
      - generic [ref=e9]:
        - heading "发现" [level=1] [ref=e10]
        - paragraph [ref=e11]: DISCOVER YOUR NEXT STORY
      - button "发现设置" [ref=e12] [cursor=pointer]: ⚙
    - tablist "发现内容" [ref=e13]:
      - tab "漫画" [ref=e14] [cursor=pointer]
      - tab "小说" [selected] [ref=e15] [cursor=pointer]
    - generic [ref=e16]:
      - generic [ref=e17]: 01 / DISCOVER / FILTERS
      - paragraph [ref=e22]: 浏览筛选
    - generic [ref=e23]:
      - generic [ref=e24]:
        - button "原站推荐" [pressed] [ref=e25] [cursor=pointer]
        - button "更新" [ref=e26] [cursor=pointer]
        - button "榜单" [ref=e27] [cursor=pointer]
      - generic [ref=e28]:
        - button "Wenku8 Library ▾" [ref=e29] [cursor=pointer]
        - button "分类" [ref=e30] [cursor=pointer]
        - button "刷新发现" [ref=e31] [cursor=pointer]: 刷新
      - generic [ref=e32]:
        - text: 原站频道
        - combobox "原站频道" [ref=e33]:
          - option "原站推荐" [selected]
          - option "文库热度推荐"
          - option "文库更新"
          - option "文库热度分级榜"
      - generic "连载状态" [ref=e34]:
        - button "全部" [pressed] [ref=e35] [cursor=pointer]
        - button "连载" [ref=e36] [cursor=pointer]
        - button "完结" [ref=e37] [cursor=pointer]
        - button "停更" [ref=e38] [cursor=pointer]
        - button "状态未知" [ref=e39] [cursor=pointer]
    - generic [ref=e40]:
      - generic [ref=e41]: 01 / BROWSE / CATALOGUE
      - paragraph [ref=e46]: 浏览结果
    - region "发现作品" [ref=e47]:
      - generic [ref=e48]:
        - button "打开 整卷飞行验收" [ref=e49] [cursor=pointer]:
          - img "整卷飞行验收" [ref=e51]
          - generic [ref=e52]:
            - heading "整卷飞行验收" [level=2] [ref=e53]
            - paragraph [ref=e54]: Ciallo 对拍工坊
            - paragraph [ref=e55]: Wenku8 Library · 完结
            - generic [ref=e56]: 验收
            - paragraph [ref=e58]: 文库热度与上升等级推荐
            - paragraph [ref=e59]: S级
        - generic [ref=e60]:
          - button "喜欢 整卷飞行验收" [ref=e61] [cursor=pointer]: ♡ 喜欢
          - button "屏蔽" [ref=e62] [cursor=pointer]
          - button "分享" [ref=e63] [cursor=pointer]
    - paragraph [ref=e65]: 已显示当前可用作品
    - button "下载任务" [ref=e66] [cursor=pointer]
    - dialog "整卷飞行验收" [active] [ref=e70]:
      - generic [ref=e72]:
        - generic [ref=e73]:
          - img "整卷飞行验收" [ref=e77]
          - generic [ref=e78]:
            - paragraph [ref=e79]: 整卷飞行验收
            - paragraph [ref=e80]: Ciallo 对拍工坊
            - paragraph [ref=e81]: Wenku8 Library
            - generic [ref=e82]:
              - generic [ref=e83]: 已完结
              - generic [ref=e84]: EPUB
              - generic [ref=e85]: 中文
        - generic [ref=e86]:
          - generic [ref=e87]:
            - generic [ref=e88]:
              - paragraph [ref=e89]: 字数
              - paragraph [ref=e90]: 1,200 字
            - generic [ref=e91]:
              - paragraph [ref=e92]: 源站目录
              - paragraph [ref=e93]: 2 章
          - generic [ref=e94]:
            - generic [ref=e95]:
              - paragraph [ref=e96]: 收录卷数
              - paragraph [ref=e97]: 1 卷
            - generic [ref=e98]:
              - paragraph [ref=e99]: 下载大小
              - paragraph [ref=e100]: 0.0 MB
          - generic [ref=e101]:
            - generic [ref=e102]:
              - paragraph [ref=e103]: 出版社
              - paragraph [ref=e104]: 对拍工坊
            - generic [ref=e105]:
              - paragraph [ref=e106]: 阅读版本
              - paragraph [ref=e107]: 中文译本 · 文库版
        - generic [ref=e108]:
          - paragraph [ref=e109]: 连载进度
          - paragraph [ref=e110]: 源站更新 2026-11-20T00:00:00Z
        - generic [ref=e111]: 验收
        - generic [ref=e113]:
          - generic [ref=e114]:
            - generic [ref=e115]: 01 / SYNOPSIS
            - paragraph [ref=e120]: 作品简介
          - paragraph [ref=e121]: 用于验收「已下载小说详情封面飞行」的真实条目。
        - generic [ref=e122]: 含插图；译者以书内标注为准，收录可能晚于原版发行。
      - button "整本下载到书架" [ref=e127] [cursor=pointer]
  - generic [ref=e130]:
    - button "书库" [ref=e131] [cursor=pointer]
    - button "发现" [ref=e138] [cursor=pointer]
    - button "书架" [ref=e148] [cursor=pointer]
    - button "统计" [ref=e163] [cursor=pointer]
    - button "设置" [ref=e167] [cursor=pointer]
```