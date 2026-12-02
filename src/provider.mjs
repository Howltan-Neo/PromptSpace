const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

export class ProviderError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProviderError';
  }
}

function endpoint(baseUrl, path) {
  const base = new URL(baseUrl);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error('模型服务地址必须是没有凭据或查询参数的 HTTP(S) 地址');
  }
  base.pathname = `${base.pathname.replace(/\/+$/, '')}/${path}`;
  return base.href;
}

async function readJSON(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new ProviderError('模型服务未返回内容');
  let size = 0;
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new ProviderError('模型服务响应过大');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ProviderError('模型服务返回了无效 JSON');
  }
}

function abortable(promise, signal) {
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    void promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
    if (signal.aborted) abort();
  });
}

async function readChatStream(response,onText,signal,resetIdle) {
  const reader = response.body?.getReader();
  if (!reader) throw new ProviderError('模型服务未返回流式内容');
  const decoder = new TextDecoder();
  let pending = '';
  let content = '';
  let model;
  let usage;
  let bytes = 0;
  let finished = false;
  let stopped = false;
  let finishReason;
  try {
    while (!finished) {
      const {done,value} = await abortable(reader.read(),signal);
      if (value?.byteLength && !stopped) resetIdle();
      if (value) bytes += value.byteLength;
      if (bytes>MAX_RESPONSE_BYTES) throw new ProviderError('模型服务响应过大');
      pending += done ? decoder.decode()+'\n' : decoder.decode(value,{stream:true});
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload==='[DONE]') {finished=true;break;}
        if (!payload) continue;
        let chunk;
        try {chunk=JSON.parse(payload);} catch {throw new ProviderError('模型服务返回了无效流式数据');}
        if (chunk?.error) throw new ProviderError('模型服务流式生成失败');
        model = chunk?.model || model;
        usage = chunk?.usage || usage;
        const choice = chunk?.choices?.[0];
        const delta = choice?.delta?.content;
        if (typeof delta==='string' && delta) {
          content += delta;
          await abortable(Promise.resolve(onText(content)),signal);
        }
        if (choice?.finish_reason) {
          if (!['stop','length'].includes(choice.finish_reason)) throw new ProviderError('模型回复未完整生成');
          finishReason=choice.finish_reason;
          stopped=true;
          resetIdle(1500);
        }
      }
      if (done) break;
    }
    if (!finished && !stopped && !content) throw new ProviderError('模型流式连接中断，请重试');
    if (!finished && !stopped) finishReason='length';
    return {choices:[{message:{content},finish_reason:finishReason}],usage,model};
  } catch (error) {
    if (stopped && signal.aborted) return {choices:[{message:{content},finish_reason:finishReason}],usage,model};
    throw error;
  } finally {
    void reader.cancel().catch(()=>{});
  }
}

function validUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const result = {};
  for (const field of ['prompt_tokens', 'completion_tokens', 'total_tokens']) {
    if (Number.isFinite(usage[field]) && usage[field] >= 0) result[field] = usage[field];
  }
  const cache = usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens;
  const reasoning = usage.completion_tokens_details?.reasoning_tokens;
  if (Number.isFinite(cache) && cache>=0) result.cached_tokens=cache;
  if (Number.isFinite(reasoning) && reasoning>=0) result.reasoning_tokens=reasoning;
  return Object.keys(result).length ? result : null;
}

export function createProvider({ baseUrl, apiKey, model, embeddingBaseUrl, embeddingApiKey, embeddingModel,
  timeoutMs = 60000, fetchImpl = (url, options) => globalThis.fetch(url, options) } = {}) {
  async function request({ url, key, payload, signal, onText }) {
    if (!key) throw new Error('尚未配置模型 API Key');
    signal?.throwIfAborted();
    const controller = new AbortController();
    const cancel = () => controller.abort(signal.reason);
    signal?.addEventListener('abort', cancel, { once: true });
    const idleMs=Math.max(1,Math.min(timeoutMs,300000));
    let idle;
    const resetIdle=(ms=idleMs)=>{
      clearTimeout(idle);
      idle=setTimeout(()=>controller.abort(),Math.min(idleMs,ms));
    };
    const timer=setTimeout(()=>controller.abort(),onText ? Math.max(180000,idleMs) : idleMs);
    if (onText) resetIdle();
    try {
      let response;
      try {
        response = await abortable(fetchImpl(url, {
          method: payload === undefined ? 'GET' : 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify(payload),
          // Workers only support manual and follow. Reject redirects without forwarding the key.
          redirect: 'manual',
          signal: controller.signal,
        }),controller.signal);
      } catch {
        throw new ProviderError('无法连接模型服务');
      }
      if (!response.ok) {
        // Provider error bodies can contain sensitive data. Preserve only the status.
        void response.body?.cancel().catch(() => {});
        const error = new ProviderError(`模型服务请求失败（HTTP ${response.status}）`);
        error.status = response.status;
        throw error;
      }
      if (onText && /^text\/event-stream\b/i.test(response.headers.get('content-type') || '')) {
        resetIdle();
        const data=await readChatStream(response,onText,controller.signal,resetIdle);
        signal?.throwIfAborted();
        return data;
      }
      return await abortable(readJSON(response),controller.signal);
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? new Error('任务已取消');
      if (controller.signal.aborted) throw new ProviderError('模型服务请求超时');
      throw error;
    } finally {
      clearTimeout(timer);
      clearTimeout(idle);
      signal?.removeEventListener('abort', cancel);
    }
  }

  return {
    async listModels({signal} = {}) {
      const response = await request({url:endpoint(baseUrl,'models'),key:apiKey,signal});
      if (!Array.isArray(response?.data)) throw new ProviderError('供应商未提供可读取的模型列表');
      return [...new Set(response.data.map(item=>item?.id ?? item?.name)
        .filter(value=>typeof value==='string' && /^[\w./:@-]{1,120}$/.test(value)))].slice(0,300);
    },
    async chat({ messages, signal, temperature = 0.2, model: selectedModel = model, json = true, maxTokens, onText }) {
      if (!baseUrl || !selectedModel) throw new Error('尚未配置文本模型地址和名称');
      const payload = { model: selectedModel, messages };
      const modern = /^(?:gpt-5|o[134])(?:$|[-.])/.test(selectedModel);
      if (!modern) payload.temperature = temperature;
      if (Number.isSafeInteger(maxTokens) && maxTokens>0) payload[modern?'max_completion_tokens':'max_tokens'] = maxTokens;
      if (json) payload.response_format = { type: 'json_object' };
      const url = endpoint(baseUrl, 'chat/completions');
      let data;
      if (onText) {
        try {
          data = await request({url,key:apiKey,signal,onText,payload:{...payload,stream:true,stream_options:{include_usage:true}}});
        } catch (error) {
          if (![400,422,501].includes(error?.status)) throw error;
          if (error.status!==501) {
            try { data=await request({url,key:apiKey,signal,onText,payload:{...payload,stream:true}}); }
            catch (retryError) { if (![400,422,501].includes(retryError?.status)) throw retryError; }
          }
        }
      }
      data ??= await request({url,key:apiKey,signal,payload});
      const content = data?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) throw new ProviderError('模型未返回有效文本');
      const finishReason=data.choices[0].finish_reason;
      return { content, usage: validUsage(data.usage), model: data.model || selectedModel,
        ...(finishReason==='length' ? {truncated:true} : {}) };
    },
    async embed({ input, signal }) {
      if (!embeddingBaseUrl || !embeddingModel) throw new Error('尚未配置 Embedding 模型地址和名称');
      const inputs = Array.isArray(input) ? input : [input];
      if (!inputs.length || inputs.some(text => typeof text !== 'string' || !text.trim())) throw new Error('Embedding 输入不能为空');
      const data = await request({ url: endpoint(embeddingBaseUrl, 'embeddings'), key: embeddingApiKey || apiKey, signal, payload: { model: embeddingModel, input: inputs } });
      const rows = data?.data;
      if (!Array.isArray(rows) || rows.length !== inputs.length) throw new Error('Embedding 响应数量不匹配');
      const ordered = [...rows].sort((a, b) => a.index - b.index);
      if (ordered.some((row, index) => row.index !== index || !Array.isArray(row.embedding) || !row.embedding.length || row.embedding.some(value => !Number.isFinite(value)))) {
        throw new Error('Embedding 响应格式无效');
      }
      const dimension = ordered[0].embedding.length;
      if (ordered.some(row => row.embedding.length !== dimension)) throw new Error('Embedding 向量维度不一致');
      return { vectors: ordered.map(row => row.embedding), usage: validUsage(data.usage), model: data.model || embeddingModel };
    },
  };
}
