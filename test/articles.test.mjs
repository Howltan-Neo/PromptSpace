import test from 'node:test';
import assert from 'node:assert/strict';
import { articleResults } from '../web/articles.js';

test('article source filters recognize share and legacy domains and combine with text search',()=>{
  const articles=[
    ['wx','微信设计文章','https://mp.weixin.qq.com/s?sn=test'],
    ['note','小红书笔记','https://xhslink.com/example'],
    ['video','抖音图文','https://v.douyin.com/example'],
    ['post','X 设计长文','https://twitter.com/example/status/1'],
    ['web','其他网站','https://x.com.example.org/item'],
  ];
  const assets=articles.map(([id,title])=>({id,title,type:'article',status:'active',sourceIds:[id]}));
  const sources=articles.map(([id,,url])=>({id,url}));
  const results=(platform,query='')=>articleResults({assets,sources,platform,query});
  for (const [index,platform] of ['wechat','xiaohongshu','douyin','x','other'].entries()) {
    const filtered=results(platform);
    assert.equal(filtered.count,1);
    assert.ok(filtered.markup.includes(articles[index][1]));
  }
  assert.equal(results('', '设计').count,2);
  assert.equal(results('x','设计').count,1);
  assert.equal(results('douyin','设计').count,0);
});
