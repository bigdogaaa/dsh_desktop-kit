// Build from unmodified upstream sources. Arguments are package directories, not registries.
import {createRequire} from 'node:module'
import {resolve,join} from 'node:path'
import {readFileSync,writeFileSync} from 'node:fs'
const [auto,rules,modules,esbuild] = process.argv.slice(2).map(x=>resolve(x))
const req=createRequire(import.meta.url)
const {build} = req(esbuild || 'esbuild')
for(const [path,name,version] of [[auto,'dsh-auto-review','0.15.5'],[rules,'dsh-permission-rules','0.9.0']]){
  const pkg=JSON.parse(readFileSync(join(path,'package.json')))
  if(pkg.name!==name || pkg.version!==version) throw Error('Unsupported package '+pkg.name+'@'+pkg.version)
}
await build({absWorkingDir:import.meta.dirname,entryPoints:['index.mjs'],outfile:'dsh-shell-approval.mjs',
  alias:{'auto-review-src':join(auto,'src'),'permission-rules-src':join(rules,'src')},
  nodePaths: [modules],bundle:true,platform:'node',target:'node22',format:'esm',treeShaking:true,
  // Drop the unused reviewer schema and its initialization, not DSH runtime validation.
  plugins:[{name:'unused-schema',setup(b){
    b.onLoad({filter:/[\\/]review\.ts$/},({path})=>({loader:'ts',contents:readFileSync(path,'utf8')
      .replace('\nassertObjectJsonSchema(VERDICT_SCHEMA)','\n/* @__PURE__ */assertObjectJsonSchema(VERDICT_SCHEMA)')}))
    b.onResolve({filter:/^@deepseek-ai\//},({path})=>({path,external:true,sideEffects:false}))
  }}],legalComments:'inline',minifyWhitespace:true,
  banner:{js:'// Includes functions from PerryLink dsh-auto-review 0.15.5 and dsh-permission-rules 0.9.0 (Apache-2.0). See NOTICE.txt.\nimport {createRequire as __load} from "node:module";const require=__load(import.meta.url);'}})
writeFileSync(join(import.meta.dirname,'NOTICE.txt'),['dsh-auto-review 0.15.5 and dsh-permission-rules 0.9.0 by PerryLink. Selected functions bundled with tree shaking. Omitted initialization of the unused review schema.', 'https://github.com/PerryLink/dsh-auto-review','https://github.com/PerryLink/dsh-permission-rules',readFileSync(join(auto,'LICENSE'),'utf8'),'yaml',readFileSync(join(modules,'yaml','LICENSE'),'utf8')].join('\n'))
