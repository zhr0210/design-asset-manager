import React from 'react'
import type { ModelAcquisitionReview, ModelDependency } from '../../../shared/contracts/managed-model-library.contract'

const roles = { weights: '权重', projector: '视觉投影', tokenizer: '分词器', configuration: '配置' }
const size = (bytes: number) => bytes < 1024 ** 2 ? bytes.toLocaleString() + ' B'
  : bytes < 1024 ** 3 ? (bytes / 1024 ** 2).toFixed(2) + ' MiB' : (bytes / 1024 ** 3).toFixed(2) + ' GiB'

function FileDetails({ file }: { file: ModelDependency }) {
  return <span style={{ overflowWrap: 'anywhere' }}>{file.name} · {size(file.bytes)} · SHA-256 {file.sha256}</span>
}

export default function ModelInstallContents({ review }: { review: ModelAcquisitionReview }) {
  const { files, requirements, bytes, reusedBytes, stagingBytes, requiredBytes, freeDiskBytes } = review
  return <>
    <p>制品 {size(bytes)} · 复用 {size(reusedBytes)} · 新增磁盘 {size(review.additionalBytes)} · 当前可用 {size(freeDiskBytes)}</p>
    <p>传输临时占用 {size(stagingBytes)}，核验后就地转为安装文件。含磁盘预留至少需要 {size(requiredBytes)}。</p>
    <details><summary>制品明细与完整摘要 · {files.length} 个文件</summary>
      <ul>{files.map(file => <li key={file.name}>{roles[file.role]} · <FileDetails file={file} /></li>)}</ul>
    </details>
    {requirements.engine === 'transformers'
      ? <p>使用已选择的 Python 环境，需另备 Torch、Transformers、Pillow 和 psutil。CPU float32 预计内存 {size(review.loadRamBytes)}。</p>
      : <section aria-label="本机运行包与许可">
        <p>安装制品后，首次验证时按执行位置准备一套运行包，已有包先复核再复用。</p>
        {!requirements.options.length && <p role="alert">此平台暂无兼容的运行包，不能启用此组合。</p>}
        {requirements.options.map(option => <details key={option.variant}>
          <summary>llama.cpp {option.release} · {option.variant} · {option.installed ? '已安装，使用前复核' :
            '需下载 ' + size(option.downloadBytes) + '，另需可用空间 ' + size(option.requiredBytes)}</summary>
          <p>{option.license} · 含下载和解压预留，制品与此方案共需可用空间 {size(review.additionalBytes + Math.max(option.requiredBytes, requiredBytes - review.additionalBytes))}</p>
          <ul>{option.files.map(file => <li key={file.name}><FileDetails file={file} /></li>)}</ul>
        </details>)}
      </section>}
    <p>启用前需要用本机运行环境通过双色图验证。此项验证只覆盖基础读图，不授予助手、文字定位或工具执行能力。</p>
  </>
}
