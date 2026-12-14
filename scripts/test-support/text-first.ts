import assert from 'node:assert/strict'
import type {Plugin} from 'vite'

// Trial 07 is compiled only into the isolated route. Refuse to measure if the
// production dispatch path changes underneath this treatment.
export function textFirstTrial():Plugin{
  return {
    name:'dam-trial-07-text-first',
    enforce:'pre',
    transform(source,id){
      if(!id.endsWith('/canvas/useHostAssetSearch.ts'))return null
      const replace=(anchor:string,value:string)=>{
        assert.equal(source.split(anchor).length,2,'review trial 07 against current search hook')
        source=source.replace(anchor,()=>value)
      }
      const dispatch="void ('mode' in request?requireWorkspaceClient().retrieval.query(request):requireWorkspaceClient().searchAssetsPage(request))"
      replace(dispatch,`const finalPage=${dispatch.slice(5)}
      let partial=false,settled=false
      if(window.__libraryQA.textFirst && request.mode==='hybrid' && !request.smartFilter && acceptedKey!==key){
        void requireWorkspaceClient().searchAssetsPage(lexical).then(page=>{
          if(settled||seq!==epoch.current||canceled.current===seq||!page.matches.length)return
          partial=true
          accepted.current=lexical
          setAcceptedKey(key)
          setResultVersion(value=>value+1)
          setSimilarity(null)
          setMatches(page.matches.map(m=>({asset:mapSearchAsset(m.asset,lexical),explanation:m.explanation})))
          accept(page)
          setNotice('先显示文字匹配。')
        },()=>{})
      }
      void finalPage`)
      const returned='.then((page:AssetSearchPage|AssetSemanticSearchPage)=>{'
      replace(returned,returned+'settled=true;')
      const rejected='},e=>{if(seq===epoch.current&&canceled.current!==seq)reportFailure(e,request)})'
      replace(rejected,rejected.replace('if(seq','settled=true;if(seq'))
      replace('acceptedKey===key&&sameOrderSource','(partial||acceptedKey===key&&sameOrderSource)')
      return {code:source,map:null}
    }
  }
}
