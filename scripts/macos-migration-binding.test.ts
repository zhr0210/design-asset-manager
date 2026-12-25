import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {pythonPackageRoots,bindPythonDependencies} from '../src/main/services/ai-runtime/python-environment-binding'
const root=await fs.mkdtemp(path.join(os.tmpdir(),'dam-python-binding-'))
try {
 const env=path.join(root,'environment'), bin=path.join(env,process.platform==='win32'?'Scripts':'bin')
 const packages=path.join(env,process.platform==='win32'?'Lib/site-packages':'lib/python3.12/site-packages')
 await fs.mkdir(bin,{recursive:true});await fs.mkdir(path.join(packages,'torch-2.7.0.dist-info'),{recursive:true})
 await fs.writeFile(path.join(env,'pyvenv.cfg'),'home = '+root+'\nversion = 3.12.11\ninclude-system-site-packages = false\n')
 const exe=path.join(bin,process.platform==='win32'?'python.exe':'python3')
 if(process.platform==='win32')await fs.writeFile(exe,'fixture executable')
 else await fs.symlink(process.execPath,exe)
 await fs.writeFile(path.join(packages,'torch-2.7.0.dist-info/RECORD'),'fixture installed metadata')
 assert.equal((await pythonPackageRoots(exe)).packages[0],packages)
 const a=createHash('sha256');await bindPythonDependencies(exe,a,['torch-']);const before=a.digest('hex')
 await fs.writeFile(path.join(packages,'torch-2.7.0.dist-info/RECORD'),'changed installed metadata')
 const b=createHash('sha256');await bindPythonDependencies(exe,b,['torch-']);assert.notEqual(b.digest('hex'),before)
 await assert.rejects(bindPythonDependencies(exe,createHash('sha256'),['missing-']),/LOCAL_DEPENDENCY_MISSING/)
 console.log('macOS migration: venv selection, metadata drift, and missing deps passed')
} finally {await fs.rm(root,{recursive:true,force:true})}
