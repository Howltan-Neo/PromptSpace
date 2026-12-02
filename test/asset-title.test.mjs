import test from 'node:test';
import assert from 'node:assert/strict';
import { assetDetailSections, assetDisplayTitle } from '../web/asset-detail.js';
import { renderComposerAssets } from '../web/composer.js';
import { galleryItems } from '../web/gallery.js';
import { promptOptionAsset } from '../web/prompt-content.js';

test('display titles remove legacy section codes and retain significant numbers', () => {
  assert.equal(assetDisplayTitle({title:'08 侧边栏 / Sidebar',sourceEntry:8}),'侧边栏 / Sidebar');
  assert.equal(assetDisplayTitle({title:'42 缩放 / Scale / Zoom',sourceEntry:42}),'缩放 / Scale / Zoom');
  assert.equal(assetDisplayTitle({title:'73 极简风 / Minimalism',sourceEntry:73}),'极简风 / Minimalism');
  assert.equal(assetDisplayTitle({title:'[07] 首屏主视觉'}),'首屏主视觉');
  assert.equal(assetDisplayTitle({title:'01 选题与提纲'}),'选题与提纲');
  assert.equal(assetDisplayTitle({title:'03 论文引言与文献综述'}),'论文引言与文献综述');
  assert.equal(assetDisplayTitle({title:'09 定稿前审校'}),'定稿前审校');
  assert.equal(assetDisplayTitle({title:'０２ 从零起草'}),'从零起草');
  assert.equal(assetDisplayTitle({title:'01 月 读书记录'}),'01 月 读书记录');
  assert.equal(assetDisplayTitle({title:'3.5 倍缩放'}),'3.5 倍缩放');
  assert.equal(assetDisplayTitle({title:'3D 卡片动效',sourceEntry:3}),'3D 卡片动效');
  assert.equal(assetDisplayTitle({title:'2026 年度汇总'}),'2026 年度汇总');
  assert.equal(assetDisplayTitle({title:'1:1 比例'}),'1:1 比例');
  assert.equal(assetDisplayTitle({title:'42 天设计计划',sourceEntry:42,sourceRef:{entries:[{number:42,title:'42 天设计计划'}]}}),'42 天设计计划');
});

test('composer renders the clean title for a stored numbered asset', () => {
  const html=renderComposerAssets({assets:[{id:'sidebar',title:'08 侧边栏 / Sidebar',sourceEntry:8,type:'prompt',status:'active'}]});
  assert.match(html,/<strong>侧边栏 \/ Sidebar<\/strong>/);
  assert.doesNotMatch(html,/08 侧边栏/);
});

test('visual inspiration uses current active covers and the same titles as the asset library', () => {
  const assets = [
    {id:'old',title:'08 侧边栏 / Sidebar',sourceEntry:8, status:'active',cover:'/api/files/figure',updatedAt:'2026-11-25'},
    {id:'new',title:'新封面',status:'active',cover:'/media/cover.webp',summary:'新版',updatedAt:'2026-11-28'},
    {id:'trash',status:'trash',cover:'/media/trash.webp'},
    {id:'archived',status:'archived',cover:'/media/archived.webp'},
    {id:'text',status:'active'},
  ];
  const files = new Map([['figure','image/gif']]);
  assert.deepEqual(galleryItems(assets,files).map(({id,title,summary,animated})=>[id,title,summary,animated]),[
    ['new','新封面','新版',false],
    ['old','侧边栏 / Sidebar','',true],
  ]);
  assets[1] = {...assets[1],title:'编辑后的封面标题',summary:'改写后的简介'};
  assert.equal(galleryItems(assets,files)[0].summary,'改写后的简介');
  assets[1] = {...assets[1],cover:''};
  assert.deepEqual(galleryItems(assets,files).map(item=>item.id),['old']);
});

test('asset details omit summaries repeated as detail and retain additional text and the copy action', () => {
  const asset = {id:'asset',type:'prompt',body:'生成一张布局示意图',summary:'将说明放在图旁。用高对比色。'};
  for (const details of ['', '  ', asset.summary, '原文要点：将说明放在图旁。', '将说明放在图旁。用高对比色！']) {
    const markup = assetDetailSections({...asset,details});
    assert.doesNotMatch(markup,/<h3>详情<\/h3>/);
    assert.match(markup,/<h3>简介<\/h3>/);
    assert.match(markup,/data-action="copy-asset-prompt"/);
  }
  assert.match(assetDetailSections({...asset,details:'窄屏时让说明排在图片下方。'}),/<h3>详情<\/h3>/);
  assert.match(assetDetailSections({...asset,summary:'版本 1.0',details:'版本 10'}),/<h3>详情<\/h3>/);
  assert.doesNotMatch(assetDetailSections({...asset,summary:'字'.repeat(110),details:'字'.repeat(110)}),/<h3>详情<\/h3>/);
  assert.doesNotMatch(assetDetailSections(promptOptionAsset(asset,{
    key:'0',body:'另一个 Prompt',summary:'短简介',details:'短简介',
  })),/<h3>详情<\/h3>/);
});
