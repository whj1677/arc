import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {AnalysisResult,ReadingState,Snapshot} from '../src/shared';
import {readingQuestionTarget} from '../src/ui/reading-target';
import {guideStepLinks} from '../src/feature-graph-guide';
import {callStepKey} from '../src/ui/function-sequence-model';

test('unexplained files and directories retain exact scope; root asks about the whole project',()=>{
  const snapshot={files:[{path:'src/main.ts'}]} as Snapshot;
  const reading={view:'files',selected:'',file:'src/main.ts'} as ReadingState;
  assert.deepEqual(readingQuestionTarget(undefined,reading,'project',snapshot).target,{kind:'file',id:'src/main.ts'});
  assert.deepEqual(readingQuestionTarget(undefined,{...reading,file:'src'},'project',snapshot).target,{kind:'directory',id:'src'});
  assert.deepEqual(readingQuestionTarget(undefined,{...reading,file:''},'project',snapshot).target,{kind:'feature',id:'project'});
});

test('business steps and repeated function calls preserve their own context rather than the common callee',()=>{
  const path='save:path';
  const steps=[{id:'first',text:'首次保存'},{id:'retry',text:'失败后重试'}].map(s=>({...s,to_node_id:'save'}));
  const business=steps.map((s,i)=>({id:'reading.1.'+(i+1),title:s.text,node_ids:['save']}));
  const result={nodes:[{node_id:'save',label:'保存'}],edges:[],reading_guide:{steps:business,roles:[],handoffs:[],
    paths:[{id:path,step_ids:business.map(s=>s.id)}]},function_walkthroughs:[{id:path,steps}]} as unknown as AnalysisResult;
  const links=guideStepLinks(result,result.reading_guide!);
  for(const [index,step] of business.entries()){
    const reading={view:'timeline',selected:'step:'+step.id} as ReadingState;
    assert.deepEqual(readingQuestionTarget(result,reading,'feature',undefined).target,{kind:'step',id:step.id});
    const id=callStepKey(path,steps[index].id);
    assert.equal(links.get(step.id)?.step_key,id);
    assert.deepEqual(readingQuestionTarget(result,{...reading,view:'functions',selected:id},'feature',undefined).target,{kind:'call_step',id});
  }
});
