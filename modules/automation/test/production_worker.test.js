const test=require('node:test');const assert=require('node:assert/strict');const{conditionPass,processJob}=require('../production_worker');

test('conditionPass evaluates equality and nested context references',()=>{assert.equal(conditionPass({field:'status',operator:'equals',value:'paid'},{status:'paid'}),true);assert.equal(conditionPass({field:'status',operator:'equals',value:'paid'},{status:'pending'}),false);assert.equal(conditionPass({left:'{{customer.score}}',operator:'gte',right:80},{customer:{score:91}}),true);});

test('conditionPass supports contains and existence',()=>{assert.equal(conditionPass({field:'message',operator:'contains',value:'urgent'},{message:'urgent lead'}),true);assert.equal(conditionPass({field:'missing',operator:'exists'},{message:'x'}),false);});


function workflowPool(priorStatus, priorOutput={taskId:'already-created',status:'created'}) {
  const calls=[];
  return {
    calls,
    async query(sql,params=[]) {
      calls.push({sql:String(sql),params});
      if(String(sql).includes('SELECT * FROM bos_workflow_executions')) {
        return {rowCount:1,rows:[{id:'execution-1',status:'running',input:{customer:{id:'c1'}}}]};
      }
      if(String(sql).includes('SELECT status,output FROM bos_execution_steps')) {
        return {rowCount:1,rows:[{status:priorStatus,output:priorOutput}]};
      }
      if(String(sql).includes('SELECT attempts,max_attempts FROM bos_jobs')) {
        return {rowCount:1,rows:[{attempts:1,max_attempts:3}]};
      }
      return {rowCount:0,rows:[]};
    }
  };
}

const retryJob={id:'job-1',type:'workflow.execute',workspace_id:'workspace-1',payload:{
  executionId:'execution-1',
  definition:{steps:[{id:'create-task',action:'create_task',input:{title:'Do not duplicate'}}]}
}};

test('processJob reuses completed step output instead of repeating its action',async()=>{
  const pool=workflowPool('completed');
  await processJob(pool,retryJob);
  assert.equal(pool.calls.some(x=>x.sql.includes('INSERT INTO bos_records')),false);
  assert.equal(pool.calls.some(x=>x.sql.includes("UPDATE bos_jobs SET status='completed'")),true);
});

test('processJob fails safely when a retried step has an ambiguous running outcome',async()=>{
  const pool=workflowPool('running');
  await processJob(pool,retryJob);
  assert.equal(pool.calls.some(x=>x.sql.includes('INSERT INTO bos_records')),false);
  const jobFailure=pool.calls.find(x=>x.sql.includes('UPDATE bos_jobs SET status=$1'));
  assert.equal(jobFailure.params[0],'failed');
  assert.equal(pool.calls.some(x=>x.sql.includes("UPDATE bos_workflow_executions SET status='failed'")),true);
});
