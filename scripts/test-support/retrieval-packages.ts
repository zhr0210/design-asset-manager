import fs from 'node:fs/promises'
import {constants,createWriteStream} from 'node:fs'
import {pipeline} from 'node:stream/promises'
import path from 'node:path'
import {createHash} from 'node:crypto'

interface PinnedFile {name:string;bytes:number;sha256:string}
export const packages={
  gemma:{
    repository:'google/embeddinggemma-2',revision:'f9972ac22e696a105c482202646979e33e4b5a1e',
    text:'SearchQuery-original-text-8192',image:'rgb-image-280-white',runner:'scripts/test-support/embeddinggemma_probe.py',
    files:[
      {name:'1_Pooling/config.json',bytes:90,sha256:'8759bdf7c77efc7df7723f64856a593c8943b71ee38baf2a88771fbaf78438f9'},
      {name:'2_Normalize/config.json',bytes:97,sha256:'cdb09dfca347a56aa2d691744e38d5ad3c7cbc2834e7181272b9a15328b82524'},
      {name:'chat_template.jinja',bytes:1016,sha256:'4b852efc0b9960283e735363331e6f325b33bc74bdbaa076f595bc4e9b94d85e'},
      {name:'config.json',bytes:4455,sha256:'b8f1e9931b57fbc054acdb445c41765d55b0074c58d145fa82839941ad1b5bb3'},
      {name:'config_sentence_transformers.json',bytes:1565,sha256:'031e56a498d33c349ab489a21885bcfe25b4fcba841149dc99e1e90d4a7c28f5'},
      {name:'model.safetensors',bytes:1488915288,sha256:'197a32965d4b1105faf060417baa899e193fb73cd401f42ec9295234d5553d79'},
      {name:'modules.json',bytes:413,sha256:'3d02572a0455b832de67fb8e63a54981bc7e8b46e337c95e917bd8122a533bfd'},
      {name:'preprocessor_config.json',bytes:511,sha256:'ea2ae257e901064abdd98dceb19f2b0da06af600bed15e0f99f5c85c37ee9d78'},
      {name:'processor_config.json',bytes:1788,sha256:'168f6a08522f3ce5dea596d94d003af2fd691742d4f41fe1f9d8cce76bfbf69c'},
      {name:'sentence_bert_config.json',bytes:747,sha256:'b1bcd9f2dce3ae863b359e87d0710b5dbc3314a59ecb4e2f97c7778fc8e4b228'},
      {name:'tokenizer.json',bytes:32170510,sha256:'4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4'},
      {name:'tokenizer.model',bytes:4689013,sha256:'e594c8a90eb08d8bda498ff4747977dc827ae0c3c56b5c0d41a605a22d02ef03'},
      {name:'tokenizer_config.json',bytes:1599,sha256:'17bd5d6e9364ca49a534e1502076593317c298d4a663623091ed45388f004874'}
    ]
  },
  siglip:{
    repository:'google/siglip2-base-patch16-224',revision:'75de2d55ec2d0b4efc50b3e9ad70dba96a7b2fa2',
    text:'siglip2-original-text-64-v1',image:'siglip2-rgb-224-v1',runner:'ai-service/tools/retrieval_worker.py',
    files:[
      {name:'config.json',bytes:253,sha256:'fe8b5fe6d5734360678fd71c11c21e1ea3364bd8598d34295d9206335973ffd7'},
      {name:'model.safetensors',bytes:1500800904,sha256:'612923381c76ec5a9bed335d1c48827e3f2e506ac31b044b63b2031fadee6a0b'},
      {name:'preprocessor_config.json',bytes:394,sha256:'9b36b57ebaf20f09bf4c22100ccc21877ea6bfe5aead0c00c59f8af8ccefacfc'},
      {name:'special_tokens_map.json',bytes:636,sha256:'baec30ea10906f16adb8c18af7a34023002c1746542612b8b41c9f09e1351351'},
      {name:'tokenizer.json',bytes:34363039,sha256:'cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322'},
      {name:'tokenizer.model',bytes:4241003,sha256:'61a7b147390c64585d6c3543dd6fc636906c9af3865a5548f27f31aee1d4c8e2'},
      {name:'tokenizer_config.json',bytes:47164,sha256:'14afe629fe4959b9e0d51e1852b8d9f7ad074f90a1a7125a4fcdd17f06e78fc8'}
    ]
  }
}

const visionFiles=new Set(['MiniCPM-V-4_7-1B-Q4_K_M.gguf','MiniCPM-V-4_7-1B-F16.gguf','mmproj-model-f16.gguf'])

export async function inspectFiles(items:PinnedFile[],source:string,signal:AbortSignal) {
  signal.throwIfAborted()
  const top=await fs.lstat(source)
  if(!path.isAbsolute(source)||!top.isDirectory()||top.isSymbolicLink())throw Error('PROBE_SOURCE')
  const root=await fs.realpath(source)
  const files=[]
  for(const {name,bytes,sha256} of items){
    signal.throwIfAborted()
    const file=path.join(root,name)
    if((!visionFiles.has(name) && !/^(?:(?:1_Pooling|2_Normalize)\/)?[a-z_]+\.[a-z]+$/.test(name)) || await fs.realpath(file)!==file)throw Error('PROBE_SOURCE')
    const stat=await fs.lstat(file)
    if(!stat.isFile() || stat.isSymbolicLink() || stat.size!==bytes)throw Error('PROBE_SOURCE')
    files.push({file,stat,name,bytes,sha256})
  }
  return files
}

export async function prepareFiles(items:PinnedFile[],source:string,destination:string,signal:AbortSignal) {
  const approved=await inspectFiles(items,source,signal)
  await fs.mkdir(destination,{mode:0o700})
  for(const {file,stat,name,bytes,sha256} of approved) {
    signal.throwIfAborted()
    const copy=path.join(destination,name)
    const src=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0))
    try{
      const opened=await src.stat()
      if(opened.dev!==stat.dev||opened.ino!==stat.ino||opened.size!==bytes)throw Error('PROBE_SOURCE')
      await fs.mkdir(path.dirname(copy),{recursive:true,mode:0o700})
      const hash=createHash('sha256')
      const stream=src.createReadStream({autoClose:false,end:bytes-1})
      stream.on('data',data=>hash.update(data))
      await pipeline(stream,createWriteStream(copy,{flags:'wx',mode:0o600}),{signal})
      if(hash.digest('hex')!==sha256||(await src.stat()).size!==bytes)throw Error('PROBE_DIGEST')
    }finally{await src.close()}
  }
}
