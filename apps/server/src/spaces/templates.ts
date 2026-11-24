const baseStyle = `<style>
*{box-sizing:border-box}body{margin:0;background:#fff;color:#24272b;font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif}button,input,textarea{font:inherit}button{cursor:pointer;border:1px solid #e5e9ef;background:#fff;border-radius:6px;padding:7px 12px;color:#475569}button:hover{background:#f5f7fb}input,textarea{border:1px solid #e5e9ef;border-radius:6px;padding:9px;width:100%;background:#fff;color:#24272b}input:focus,textarea:focus{outline:2px solid #3488ff33}h1{font-size:28px;margin:0;letter-spacing:-.7px}h2{font-size:15px;margin:0 0 18px}.muted{color:#8b95a3;font-size:13px}header{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:26px;border-bottom:1px solid #eceef1}.columns{display:grid;grid-template-columns:1.3fr 1fr}.column{padding:24px 26px}.column+.column{border-left:1px solid #eceef1}.row{display:flex;align-items:center;gap:10px}.row input[type=checkbox]{width:16px;accent-color:#3488ff}.todo{padding:10px 0}.todo span{flex:1}.done{text-decoration:line-through;color:#a0a7b1}.small{padding:2px 7px;color:#98a2b1;border:0}.primary{background:#3488ff;color:white;border-color:#3488ff}.primary:hover{background:#2479ed}.time-block{padding:12px;margin:10px 0;border-left:3px solid #85b6fa;background:#eef5ff;border-radius:5px}.time-block strong{display:block;font-size:14px;color:#3e6fa8}.time-block small{color:#7d94b0}.section{margin-top:30px;border-top:1px solid #eceef1;padding-top:22px}.empty{color:#a0a8b2;padding:25px 0;font-size:14px}dialog{border:1px solid #e5e9ef;border-radius:10px;padding:24px;max-width:90vw;width:360px}dialog::backdrop{background:#25364d30}dialog label{display:block;margin:12px 0;font-size:13px}.error{color:#b4535d;font-size:13px}@media(max-width:620px){.columns{grid-template-columns:1fr}.column+.column{border-left:0;border-top:1px solid #eceef1}header{padding:20px;flex-wrap:wrap}.column{padding:22px 20px}h1{font-size:25px}}
</style>`;

export function spaceTemplate(template: "blank" | "daily") {
  if (template === "blank")
    return `${baseStyle}
  <main style="max-width:760px;padding:32px;margin:auto"><h1>我的空间</h1><p class="muted">写下想法，也可以回到聊天让助手把这里改成一个小应用。</p><textarea id="note" aria-label="空间笔记" placeholder="从一条想法开始…" style="height:430px;border:0;padding:0;line-height:1.9;resize:vertical"></textarea></main>
  <script>
    const note = document.getElementById('note');
    note.value = window.openfuseSpace.state.note || '';

    note.addEventListener('input', () => window.openfuseSpace.save({note: note.value}));
  </script>`;
  return `${baseStyle}
  <header><div><span class="muted">每日计划</span><h1 id="date-label"></h1></div><div class="row"><button id="prev" aria-label="前一天">‹</button><button id="today">今天</button><button id="next" aria-label="后一天">›</button></div></header>
  <main class="columns"><section class="column"><div class="row" style="justify-content:space-between"><h2>时间安排</h2><button id="new-block" class="primary">＋ 时间块</button></div><div id="blocks"></div></section><section class="column"><h2>待办事项</h2><form id="todo-form" class="row"><input id="task" maxlength="140" placeholder="添加一件要做的事…" aria-label="新待办"><button class="primary">添加</button></form><div id="tasks"></div><div class="section"><h2>留给自己</h2><textarea id="note" rows="5" placeholder="记下今天的一点想法…" aria-label="今日随记"></textarea><span class="muted">更改会自动保存</span></div></section></main>
  <dialog id="dialog"><form id="block-form"><h2>新建时间块</h2><label>准备做什么<input id="title" required maxlength="100"></label><div class="row"><label>开始<input id="start" type="time" required value="09:00"></label><label>结束<input id="end" type="time" required value="10:00"></label></div><p id="error" class="error"></p><div class="row"><button type="button" id="cancel">取消</button><button class="primary">保存</button></div></form></dialog>
  <script>
  const $ = id => document.getElementById(id);
  const key = date => [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  let selected = key(new Date());
  const days = window.openfuseSpace.state.days || {};

  const day = () => days[selected] ||= {tasks:[],blocks:[],note:''};
  const save = () => window.openfuseSpace.save({days});
  function remove(kind,id) {day()[kind] = day()[kind].filter(item=>item.id!==id); save(); render();}
  function render(){
    const date = new Date(selected+'T12:00:00');
    $('date-label').textContent=date.toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'});
    $('tasks').replaceChildren(); $('blocks').replaceChildren(); $('note').value=day().note;
    for(const task of day().tasks){
      const row=document.createElement('div'); row.className='row todo';
      const check=document.createElement('input'); check.type='checkbox';check.checked=task.done;check.setAttribute('aria-label',task.title);
      check.onchange=()=>{task.done=check.checked;save();render();};
      const text=document.createElement('span');text.textContent=task.title;text.className=task.done?'done':'';
      const button=document.createElement('button');button.textContent='×';button.className='small';button.setAttribute('aria-label','删除 '+task.title);button.onclick=()=>remove('tasks',task.id);
      row.append(check,text,button);$('tasks').append(row);
    }
    for(const block of [...day().blocks].sort((a,b)=>a.start.localeCompare(b.start))){
      const row=document.createElement('div');row.className='time-block row';
      const text=document.createElement('div');text.style.flex='1';
      const time=document.createElement('small');time.textContent=block.start+' – '+block.end;
      const title=document.createElement('strong');title.textContent=block.title;text.append(time,title);
      const button=document.createElement('button');button.textContent='×';button.className='small';button.setAttribute('aria-label','删除 '+block.title);button.onclick=()=>remove('blocks',block.id);
      row.append(text,button);$('blocks').append(row);
    }
    if(!day().blocks.length){const text=document.createElement('p');text.className='empty';text.textContent='给重要的事安排一段时间。';$('blocks').append(text);}
  }
  $('todo-form').onsubmit=event=>{event.preventDefault();const title=$('task').value.trim();if(!title)return;day().tasks.push({id:Math.random().toString(36).slice(2),title,done:false});$('task').value='';save();render();};
  $('note').oninput=()=>{day().note=$('note').value;save();};
  function changeDate(offset){save();const date=new Date(selected+'T12:00:00');date.setDate(date.getDate()+offset);selected=key(date);render();}
  $('prev').onclick=()=>changeDate(-1);$('next').onclick=()=>changeDate(1);$('today').onclick=()=>{save();selected=key(new Date());render();};
  $('new-block').onclick=()=>{$('error').textContent='';$('dialog').showModal();};$('cancel').onclick=()=>$('dialog').close();
  $('block-form').onsubmit=event=>{event.preventDefault();const title=$('title').value.trim();const start=$('start').value,end=$('end').value;if(!title||end<=start){$('error').textContent='请填写名称，并让结束时间晚于开始时间。';return;}if(day().blocks.some(block=>start<block.end&&end>block.start)){$('error').textContent='这段时间已有安排，请调整时间。';return;}day().blocks.push({id:Math.random().toString(36).slice(2),title,start,end});save();$('dialog').close();$('title').value='';render();};
  render();
  </script>`;
}
