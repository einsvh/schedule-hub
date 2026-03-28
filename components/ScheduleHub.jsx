"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { supabase } from "@/lib/supabase";

// ─── Constants ────────────────────────────────────────────────────────────────
const DAYS_VI   = ["CN","T2","T3","T4","T5","T6","T7"];
const DAYS_FULL = ["Chủ nhật","Thứ 2","Thứ 3","Thứ 4","Thứ 5","Thứ 6","Thứ 7"];
const MONTHS_VI = ["Tháng 1","Tháng 2","Tháng 3","Tháng 4","Tháng 5","Tháng 6","Tháng 7","Tháng 8","Tháng 9","Tháng 10","Tháng 11","Tháng 12"];

const STATUS_CONFIG = {
  todo:  { label:"Chờ làm",    bg:"#f5f5f5", border:"#ddd",    dot:"#bbb" },
  doing: { label:"Đang làm",   bg:"#f0faf5", border:"#b2e8cf", dot:"#2eaa70" },
  done:  { label:"Hoàn thành", bg:"#fdfbec", border:"#e8d87a", dot:"#b8980a" },
};
const PRIORITY_LABEL = { high:"Cao", medium:"Vừa", low:"Thấp" };
const PRIORITY_COLOR = { high:"#FF7A5C", medium:"#d4a012", low:"#5B8FFF" };
const icons   = ["◈","◉","◆","◎","▣","◐","◑","◒","★","♦","♠","♣"];
const palette = ["#E8C547","#5B8FFF","#FF7A5C","#52D9A0","#C47AFF","#FF9F5B","#5BE8D9","#FF5B9F"];

// ─── Pure helpers ─────────────────────────────────────────────────────────────
function toDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
function today() { return toDateStr(new Date()); }
function getStats(tasks=[]) {
  return {
    total: tasks.length,
    done:  tasks.filter(t=>t.status==="done").length,
    doing: tasks.filter(t=>t.status==="doing").length,
    todo:  tasks.filter(t=>t.status==="todo").length,
  };
}

// hobby.checkins là object { "2026-03-28": { done, note }, ... }
function weekRate(hobby) {
  const now = new Date();
  const dow  = now.getDay();
  const days = [];
  for (let i=0;i<7;i++) {
    const d=new Date(now); d.setDate(now.getDate()-dow+i); days.push(toDateStr(d));
  }
  const scheduled = days.filter(d=>hobby.scheduleDays.includes(new Date(d).getDay()));
  if(!scheduled.length) return null;
  const done = scheduled.filter(d=>hobby.checkins[d]?.done).length;
  return { done, total:scheduled.length, pct:Math.round(done/scheduled.length*100) };
}

function buildWeekHistory(hobby) {
  const now=new Date(), weeks=[];
  for(let w=11;w>=0;w--) {
    const ws=new Date(now); ws.setDate(now.getDate()-now.getDay()-w*7);
    let total=0,done=0;
    for(let d=0;d<7;d++) {
      const day=new Date(ws); day.setDate(ws.getDate()+d);
      const ds=toDateStr(day);
      if(hobby.scheduleDays.includes(day.getDay())) { total++; if(hobby.checkins[ds]?.done) done++; }
    }
    weeks.push({total,done,pct:total?done/total:0});
  }
  return weeks;
}

function buildCalendar(y,m) {
  const first=new Date(y,m,1).getDay(), days=[];
  for(let i=0;i<first;i++) days.push(null);
  for(let d=1;d<=new Date(y,m+1,0).getDate();d++) days.push(d);
  return days;
}

// ─── Supabase data helpers ────────────────────────────────────────────────────

// Chuyển row từ DB sang shape mà UI dùng
// projects: tasks[] được join, schedule_days → scheduleDays
// hobbies:  checkins[] được join rồi convert sang object { dateStr: {done,note} }
function shapeProject(p) {
  return { ...p, tasks: (p.tasks||[]).sort((a,b)=>a.position-b.position) };
}

function shapeHobby(h) {
  const checkins = {};
  (h.checkins||[]).forEach(c => { checkins[c.date] = { done:c.done, note:c.note||"" }; });
  return { ...h, scheduleDays: h.schedule_days||[], checkins };
}

// ─── Top-level components (phải nằm ngoài App để tránh re-mount) ──────────────
function Modal({ title, onClose, children }) {
  return (
    <div style={s.overlay} onClick={onClose}>
      <div style={s.modal} onClick={e=>e.stopPropagation()}>
        <h2 style={s.modalTitle}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

function ColorIconPicker({ color, setColor, icon, setIcon }) {
  return (
    <>
      <label style={s.label}>Màu sắc</label>
      <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:16}}>
        {palette.map(c=>(
          <div key={c} onClick={()=>setColor(c)}
            style={{width:26,height:26,borderRadius:"50%",background:c,cursor:"pointer",
              outline:color===c?`3px solid ${c}`:"3px solid transparent",outlineOffset:2}}/>
        ))}
      </div>
      <label style={s.label}>Biểu tượng</label>
      <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:20}}>
        {icons.map(ic=>(
          <div key={ic} onClick={()=>setIcon(ic)}
            style={{width:34,height:34,display:"flex",alignItems:"center",justifyContent:"center",
              fontSize:18,cursor:"pointer",borderRadius:6,
              background:icon===ic?color+"22":"transparent",
              border:icon===ic?`1px solid ${color}`:"1px solid #eee",
              color:icon===ic?color:"#aaa"}}>
            {ic}
          </div>
        ))}
      </div>
    </>
  );
}

// ─── App ──────────────────────────────────────────────────────────────────────
export default function ScheduleHub() {
  // ── State ────────────────────────────────────────────────────────
  const [projects,  setProjects]  = useState([]);
  const [hobbies,   setHobbies]   = useState([]);
  const [loading,   setLoading]   = useState(true);

  const [view,           setView]           = useState("dashboard");
  const [selectedProjId, setSelectedProjId] = useState(null);
  const [selectedHobId,  setSelectedHobId]  = useState(null);

  const dragIdx  = useRef(null);
  const dragList = useRef(null);
  const [dragOver, setDragOver] = useState(null);

  const [modal, setModal] = useState(null);

  const [projForm,    setProjForm]    = useState({ name:"", color:"#E8C547", icon:"◈" });
  const [hobForm,     setHobForm]     = useState({ name:"", color:"#52D9A0", icon:"★", scheduleDays:[] });
  const [editHobForm, setEditHobForm] = useState({ name:"", color:"", icon:"", scheduleDays:[] });
  const [taskForm,    setTaskForm]    = useState({ title:"", status:"todo", priority:"medium", due:"" });
  const [editTaskId,  setEditTaskId]  = useState(null);

  const [checkinDate,   setCheckinDate]   = useState(null);
  const [checkinNote,   setCheckinNote]   = useState("");
  const [calViewMonth,  setCalViewMonth]  = useState(() => { const n=new Date(); return {y:n.getFullYear(),m:n.getMonth()}; });

  const [sortCol, setSortCol] = useState(null);
  const [sortDir, setSortDir] = useState("asc");

  const selectedProj = projects.find(p=>p.id===selectedProjId);
  const selectedHob  = hobbies.find(h=>h.id===selectedHobId);

  // ── Load dữ liệu ban đầu ─────────────────────────────────────────
  useEffect(() => {
    async function loadAll() {
      setLoading(true);

      // Load projects kèm tasks
      const { data: projData, error: projErr } = await supabase
        .from("projects")
        .select("*, tasks(*)")
        .order("position");
      if (projErr) console.error("Load projects:", projErr.message);
      else setProjects((projData||[]).map(shapeProject));

      // Load hobbies kèm checkins
      const { data: hobData, error: hobErr } = await supabase
        .from("hobbies")
        .select("*, checkins(*)")
        .order("position");
      if (hobErr) console.error("Load hobbies:", hobErr.message);
      else setHobbies((hobData||[]).map(shapeHobby));

      setLoading(false);
    }
    loadAll();
  }, []);

  // ── Drag & Drop ──────────────────────────────────────────────────
  function onDragStart(e, list, idx) { dragIdx.current=idx; dragList.current=list; e.dataTransfer.effectAllowed="move"; }
  function onDragOver(e, idx)        { e.preventDefault(); if(idx!==dragIdx.current) setDragOver(idx); }

  async function onDrop(e, list, idx) {
    e.preventDefault();
    const from=dragIdx.current;
    if(from===null||from===idx||dragList.current!==list){ resetDrag(); return; }

    const isProj = list==="projects";
    const arr    = isProj ? [...projects] : [...hobbies];
    const setter = isProj ? setProjects   : setHobbies;
    const table  = isProj ? "projects"    : "hobbies";

    const [moved]=arr.splice(from,1); arr.splice(idx,0,moved);
    setter(arr);
    resetDrag();

    // Cập nhật position lên DB (batch update)
    const updates = arr.map((item,i)=>({ id:item.id, position:i }));
    await Promise.all(updates.map(u=>
      supabase.from(table).update({ position:u.position }).eq("id",u.id)
    ));
  }

  function resetDrag() { dragIdx.current=null; dragList.current=null; setDragOver(null); }

  // ── Sort ─────────────────────────────────────────────────────────
  const SO = {doing:0,todo:1,done:2};
  const PO = {high:0,medium:1,low:2};
  function handleSort(col) { if(sortCol===col) setSortDir(d=>d==="asc"?"desc":"asc"); else{setSortCol(col);setSortDir("asc");} }
  function getSorted(tasks=[]) {
    if(!sortCol) return tasks;
    return [...tasks].sort((a,b)=>{
      let av,bv;
      if(sortCol==="title")   {av=a.title.toLowerCase();bv=b.title.toLowerCase();}
      if(sortCol==="status")  {av=SO[a.status];bv=SO[b.status];}
      if(sortCol==="priority"){av=PO[a.priority];bv=PO[b.priority];}
      if(sortCol==="due")     {av=a.due||"9999";bv=b.due||"9999";}
      return sortDir==="asc"?(av<bv?-1:av>bv?1:0):(av>bv?-1:av<bv?1:0);
    });
  }

  // ── Project actions ──────────────────────────────────────────────
  async function addProject() {
    if(!projForm.name.trim()) return;
    const { data, error } = await supabase
      .from("projects")
      .insert({ name:projForm.name.trim(), color:projForm.color, icon:projForm.icon, position:projects.length })
      .select()
      .single();
    if(error) { console.error(error.message); return; }
    setProjects([...projects, shapeProject({...data, tasks:[]})]);
    setModal(null);
  }

  async function deleteProject(id) {
    // tasks sẽ tự xoá theo do ON DELETE CASCADE
    await supabase.from("projects").delete().eq("id",id);
    setProjects(projects.filter(p=>p.id!==id));
  }

  // ── Task actions ─────────────────────────────────────────────────
  function openAddTask()    { setTaskForm({title:"",status:"todo",priority:"medium",due:""}); setEditTaskId(null); setModal("addTask"); }
  function openEditTask(t)  { setTaskForm({title:t.title,status:t.status,priority:t.priority,due:t.due||""}); setEditTaskId(t.id); setModal("editTask"); }

  async function saveTask() {
    if(!taskForm.title.trim()) return;
    if(editTaskId) {
      // UPDATE
      const { error } = await supabase
        .from("tasks")
        .update({ title:taskForm.title, status:taskForm.status, priority:taskForm.priority, due:taskForm.due||null })
        .eq("id", editTaskId);
      if(error) { console.error(error.message); return; }
      setProjects(projects.map(p=>p.id!==selectedProjId?p:{
        ...p, tasks:p.tasks.map(t=>t.id===editTaskId?{...t,...taskForm}:t)
      }));
    } else {
      // INSERT
      const pos = selectedProj.tasks.length;
      const { data, error } = await supabase
        .from("tasks")
        .insert({ project_id:selectedProjId, title:taskForm.title, status:taskForm.status, priority:taskForm.priority, due:taskForm.due||null, position:pos })
        .select()
        .single();
      if(error) { console.error(error.message); return; }
      setProjects(projects.map(p=>p.id!==selectedProjId?p:{...p,tasks:[...p.tasks,data]}));
    }
    setModal(null);
  }

  async function deleteTask(tid) {
    await supabase.from("tasks").delete().eq("id",tid);
    setProjects(projects.map(p=>p.id!==selectedProjId?p:{...p,tasks:p.tasks.filter(t=>t.id!==tid)}));
  }

  async function cycleStatus(tid) {
    const cyc=["todo","doing","done"];
    const task = selectedProj.tasks.find(t=>t.id===tid);
    const next = cyc[(cyc.indexOf(task.status)+1)%3];
    await supabase.from("tasks").update({status:next}).eq("id",tid);
    setProjects(projects.map(p=>{
      if(p.id!==selectedProjId) return p;
      return {...p,tasks:p.tasks.map(t=>t.id!==tid?t:{...t,status:next})};
    }));
  }

  // ── Hobby actions ────────────────────────────────────────────────
  async function addHobby() {
    if(!hobForm.name.trim()||!hobForm.scheduleDays.length) return;
    const { data, error } = await supabase
      .from("hobbies")
      .insert({ name:hobForm.name.trim(), color:hobForm.color, icon:hobForm.icon, schedule_days:hobForm.scheduleDays, position:hobbies.length })
      .select()
      .single();
    if(error) { console.error(error.message); return; }
    setHobbies([...hobbies, shapeHobby({...data, checkins:[]})]);
    setModal(null);
  }

  async function deleteHobby(id) {
    // checkins sẽ tự xoá theo do ON DELETE CASCADE
    await supabase.from("hobbies").delete().eq("id",id);
    setHobbies(hobbies.filter(h=>h.id!==id));
  }

  function openEditHobby() {
    if(!selectedHob) return;
    setEditHobForm({ name:selectedHob.name, color:selectedHob.color, icon:selectedHob.icon, scheduleDays:[...selectedHob.scheduleDays] });
    setModal("editHobby");
  }

  async function saveEditHobby() {
    if(!editHobForm.name.trim()||!editHobForm.scheduleDays.length) return;
    const { error } = await supabase
      .from("hobbies")
      .update({ name:editHobForm.name.trim(), color:editHobForm.color, icon:editHobForm.icon, schedule_days:editHobForm.scheduleDays })
      .eq("id", selectedHobId);
    if(error) { console.error(error.message); return; }
    setHobbies(hobbies.map(h=>h.id!==selectedHobId?h:{
      ...h, name:editHobForm.name.trim(), color:editHobForm.color, icon:editHobForm.icon, scheduleDays:editHobForm.scheduleDays
    }));
    setModal(null);
  }

  function toggleScheduleDay(d)     { setHobForm(f=>({...f,scheduleDays:f.scheduleDays.includes(d)?f.scheduleDays.filter(x=>x!==d):[...f.scheduleDays,d].sort()})); }
  function toggleEditScheduleDay(d) { setEditHobForm(f=>({...f,scheduleDays:f.scheduleDays.includes(d)?f.scheduleDays.filter(x=>x!==d):[...f.scheduleDays,d].sort()})); }

  // ── Checkin ──────────────────────────────────────────────────────
  function openCheckin(dateStr) {
    const existing=selectedHob?.checkins[dateStr];
    setCheckinDate(dateStr);
    setCheckinNote(existing?.note||"");
    setModal("checkin");
  }

  async function toggleCheckinDone() {
    const cur = selectedHob?.checkins[checkinDate];
    const newDone = !cur?.done;

    // upsert: insert nếu chưa có, update nếu đã có (nhờ unique constraint hobby_id+date)
    const { error } = await supabase.from("checkins").upsert(
      { hobby_id:selectedHobId, date:checkinDate, done:newDone, note:checkinNote },
      { onConflict:"hobby_id,date" }
    );
    if(error) { console.error(error.message); return; }

    setHobbies(hobbies.map(h=>h.id!==selectedHobId?h:{
      ...h, checkins:{...h.checkins,[checkinDate]:{done:newDone,note:checkinNote}}
    }));
  }

  async function saveCheckinNote() {
    const cur=selectedHob?.checkins[checkinDate];
    const { error } = await supabase.from("checkins").upsert(
      { hobby_id:selectedHobId, date:checkinDate, done:cur?.done||false, note:checkinNote },
      { onConflict:"hobby_id,date" }
    );
    if(error) { console.error(error.message); return; }

    setHobbies(hobbies.map(h=>h.id!==selectedHobId?h:{
      ...h, checkins:{...h.checkins,[checkinDate]:{done:cur?.done||false,note:checkinNote}}
    }));
    setModal(null);
  }

  // ── Render helpers ───────────────────────────────────────────────
  function DragRow({ cat, idx, list, color, onOpen, onDelete, children }) {
    const isOver = dragOver===idx && dragList.current===list;
    return (
      <div draggable
        onDragStart={e=>onDragStart(e,list,idx)}
        onDragOver={e=>onDragOver(e,idx)}
        onDrop={e=>onDrop(e,list,idx)}
        onDragEnd={resetDrag}
        style={{
          ...s.row,
          borderLeft:`3px solid ${color}`,
          opacity: dragIdx.current===idx&&dragList.current===list?0.35:1,
          background: isOver?color+"0c":"#fff",
          outline: isOver?`2px solid ${color}55`:"2px solid transparent",
          transform: isOver?"translateY(-2px)":"none",
          transition:"background .12s,outline .12s,transform .12s,opacity .12s",
        }}
        onClick={onOpen}
      >
        <span style={s.dragHandle} onClick={e=>e.stopPropagation()} title="Kéo để sắp xếp">⠿</span>
        {children}
        <div style={{flex:"0 0 48px",display:"flex",justifyContent:"flex-end"}}>
          <button style={s.deleteBtn} onClick={e=>{e.stopPropagation();onDelete();}} title="Xoá">✕</button>
        </div>
      </div>
    );
  }

  function SectionHeader({ label }) {
    return <div style={{fontSize:10,color:"#bbb",textTransform:"uppercase",letterSpacing:3,marginBottom:8,marginTop:28,paddingLeft:4}}>{label}</div>;
  }

  // ── DASHBOARD ────────────────────────────────────────────────────
  function Dashboard() {
    return (
      <div>
        <SectionHeader label="📁  Dự án / Project"/>
        <div style={s.listHeader}>
          <span style={{flex:"0 0 34px"}}/>
          <span style={{flex:1}}>Tên dự án</span>
          <span style={s.colStat}>Chờ</span><span style={s.colStat}>Làm</span><span style={s.colStat}>Xong</span>
          <span style={{flex:"0 0 140px"}}>Tiến độ</span>
          <span style={{flex:"0 0 48px"}}/>
        </div>
        <div style={s.list}>
          {projects.map((cat,idx)=>{
            const st=getStats(cat.tasks), pct=st.total?Math.round(st.done/st.total*100):0;
            return (
              <DragRow key={cat.id} cat={cat} idx={idx} list="projects" color={cat.color}
                onOpen={()=>{setSelectedProjId(cat.id);setView("project");}}
                onDelete={()=>deleteProject(cat.id)}>
                <div style={{flex:1,display:"flex",alignItems:"center",gap:10,minWidth:0}}>
                  <span style={{fontSize:17,color:cat.color,flexShrink:0}}>{cat.icon}</span>
                  <span style={{fontWeight:600,fontSize:14,color:"#111",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{cat.name}</span>
                  <span style={{fontSize:11,color:"#ccc",flexShrink:0}}>{st.total} tasks</span>
                </div>
                <span style={s.colStat}><b style={{color:"#aaa"}}>{st.todo}</b></span>
                <span style={s.colStat}><b style={{color:"#2eaa70"}}>{st.doing}</b></span>
                <span style={s.colStat}><b style={{color:cat.color}}>{st.done}</b></span>
                <div style={{flex:"0 0 140px",display:"flex",alignItems:"center",gap:8}}>
                  <div style={{flex:1,height:4,background:"#eee",borderRadius:2,overflow:"hidden"}}>
                    <div style={{width:`${pct}%`,height:"100%",background:cat.color,borderRadius:2,transition:"width .4s"}}/>
                  </div>
                  <span style={{fontSize:11,color:cat.color,fontWeight:700,minWidth:28,textAlign:"right"}}>{pct}%</span>
                </div>
              </DragRow>
            );
          })}
          {projects.length===0&&<div style={s.emptyMsg}>Chưa có dự án nào.</div>}
        </div>
        <button style={{...s.addBtnSmall,marginTop:10}} onClick={()=>{setProjForm({name:"",color:"#E8C547",icon:"◈"});setModal("addProject");}}>+ Thêm dự án</button>

        <SectionHeader label="🎯  Hobby Tracker"/>
        <div style={s.listHeader}>
          <span style={{flex:"0 0 34px"}}/>
          <span style={{flex:1}}>Tên hobby</span>
          <span style={{flex:"0 0 200px"}}>Lịch tuần</span>
          <span style={{flex:"0 0 100px",textAlign:"center"}}>Tuần này</span>
          <span style={{flex:"0 0 48px"}}/>
        </div>
        <div style={s.list}>
          {hobbies.map((hob,idx)=>{
            const wr=weekRate(hob);
            return (
              <DragRow key={hob.id} cat={hob} idx={idx} list="hobbies" color={hob.color}
                onOpen={()=>{setSelectedHobId(hob.id);setView("hobby");}}
                onDelete={()=>deleteHobby(hob.id)}>
                <div style={{flex:1,display:"flex",alignItems:"center",gap:10,minWidth:0}}>
                  <span style={{fontSize:17,color:hob.color,flexShrink:0}}>{hob.icon}</span>
                  <span style={{fontWeight:600,fontSize:14,color:"#111",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{hob.name}</span>
                </div>
                <div style={{flex:"0 0 200px",display:"flex",gap:4,flexWrap:"wrap"}}>
                  {DAYS_VI.map((d,i)=>(
                    <span key={i} style={{fontSize:10,padding:"2px 5px",borderRadius:4,fontWeight:600,
                      background:hob.scheduleDays.includes(i)?hob.color+"22":"#f0f0f0",
                      color:hob.scheduleDays.includes(i)?hob.color:"#ccc",
                      border:`1px solid ${hob.scheduleDays.includes(i)?hob.color+"66":"#eee"}`}}>{d}</span>
                  ))}
                </div>
                <div style={{flex:"0 0 100px",textAlign:"center"}}>
                  {wr?<span style={{fontSize:13,fontWeight:700,color:wr.pct===100?hob.color:wr.pct>=50?"#2eaa70":"#bbb"}}>{wr.done}/{wr.total} ({wr.pct}%)</span>:<span style={{color:"#ddd",fontSize:12}}>—</span>}
                </div>
              </DragRow>
            );
          })}
          {hobbies.length===0&&<div style={s.emptyMsg}>Chưa có hobby nào.</div>}
        </div>
        <button style={{...s.addBtnSmall,marginTop:10}} onClick={()=>{setHobForm({name:"",color:"#52D9A0",icon:"★",scheduleDays:[]});setModal("addHobby");}}>+ Thêm hobby</button>
      </div>
    );
  }

  // ── PROJECT DETAIL ───────────────────────────────────────────────
  function ProjectDetail() {
    if(!selectedProj) return null;
    return (
      <div>
        <div style={{display:"flex",gap:10,marginBottom:24}}>
          {Object.entries(STATUS_CONFIG).map(([key,cfg])=>{
            const count=selectedProj.tasks.filter(t=>t.status===key).length;
            return (
              <div key={key} style={{display:"flex",alignItems:"center",gap:6,padding:"7px 14px",borderRadius:20,border:`1px solid ${cfg.border}`,background:cfg.bg,fontSize:13}}>
                <span style={{width:7,height:7,borderRadius:"50%",background:cfg.dot,display:"inline-block"}}/>
                <span style={{color:"#555"}}>{cfg.label}</span>
                <span style={{color:"#111",fontWeight:700,marginLeft:4}}>{count}</span>
              </div>
            );
          })}
        </div>
        <div style={s.tableWrap}>
          <table style={s.table}>
            <thead><tr>
              <th style={s.th}>#</th>
              {[{label:"Tên task",col:"title"},{label:"Trạng thái",col:"status"},{label:"Ưu tiên",col:"priority"},{label:"Deadline",col:"due"}].map(({label,col})=>(
                <th key={col} style={{...s.th,cursor:"pointer",userSelect:"none"}} onClick={()=>handleSort(col)}>
                  <span style={{display:"inline-flex",alignItems:"center",gap:5}}>
                    {label}
                    <span style={{fontSize:10,color:sortCol===col?selectedProj.color:"#ccc"}}>{sortCol===col?(sortDir==="asc"?"▲":"▼"):"⇅"}</span>
                  </span>
                </th>
              ))}
              <th style={s.th}/>
            </tr></thead>
            <tbody>
              {selectedProj.tasks.length===0&&<tr><td colSpan={6} style={{...s.td,textAlign:"center",color:"#ccc",padding:"48px 0"}}>Chưa có task nào.</td></tr>}
              {getSorted(selectedProj.tasks).map((task,i)=>{
                const sc=STATUS_CONFIG[task.status];
                return (
                  <tr key={task.id} style={s.tr}>
                    <td style={{...s.td,color:"#ccc",width:36,fontSize:12}}>{i+1}</td>
                    <td style={{...s.td,fontWeight:500,color:task.status==="done"?"#bbb":"#111"}}>
                      {task.status==="done"?<s>{task.title}</s>:task.title}
                    </td>
                    <td style={s.td}>
                      <button style={{display:"inline-flex",alignItems:"center",gap:5,padding:"4px 10px",borderRadius:20,background:sc.bg,border:`1px solid ${sc.border}`,fontSize:12,cursor:"pointer",fontFamily:"inherit"}}
                        onClick={()=>cycleStatus(task.id)} title="Click để đổi">
                        <span style={{width:6,height:6,borderRadius:"50%",background:sc.dot,display:"inline-block"}}/>{sc.label}
                      </button>
                    </td>
                    <td style={s.td}><span style={{fontSize:12,fontWeight:600,color:PRIORITY_COLOR[task.priority]}}>{PRIORITY_LABEL[task.priority]}</span></td>
                    <td style={{...s.td,color:"#999",fontFamily:"monospace",fontSize:13}}>{task.due||"—"}</td>
                    <td style={{...s.td,textAlign:"right"}}>
                      <button style={s.iconBtn} onClick={()=>openEditTask(task)} title="Sửa">✎</button>
                      <button style={{...s.iconBtn,color:"#FF7A5C"}} onClick={()=>deleteTask(task.id)} title="Xoá">✕</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // ── HOBBY DETAIL ─────────────────────────────────────────────────
  function HobbyDetail() {
    if(!selectedHob) return null;
    const wr=weekRate(selectedHob), history=buildWeekHistory(selectedHob);
    const {y,m}=calViewMonth, calDays=buildCalendar(y,m), todayStr=today();
    return (
      <div>
        <div style={{display:"flex",gap:16,marginBottom:28,flexWrap:"wrap"}}>
          {/* Tuần này */}
          <div style={{...s.statCard,borderColor:selectedHob.color+"44"}}>
            <div style={{fontSize:11,color:"#bbb",textTransform:"uppercase",letterSpacing:2,marginBottom:8}}>Tuần này</div>
            {wr?<><div style={{fontSize:28,fontWeight:700,color:selectedHob.color,lineHeight:1}}>{wr.pct}%</div><div style={{fontSize:12,color:"#aaa",marginTop:4}}>{wr.done}/{wr.total} buổi</div></>
              :<div style={{fontSize:14,color:"#ccc"}}>Không có lịch tuần này</div>}
          </div>
          {/* Lịch cố định */}
          <div style={{...s.statCard,borderColor:selectedHob.color+"44",flex:1}}>
            <div style={{fontSize:11,color:"#bbb",textTransform:"uppercase",letterSpacing:2,marginBottom:10}}>Lịch cố định</div>
            <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
              {DAYS_VI.map((d,i)=>(
                <div key={i} style={{padding:"5px 10px",borderRadius:6,fontSize:12,fontWeight:600,
                  background:selectedHob.scheduleDays.includes(i)?selectedHob.color:"#f5f5f5",
                  color:selectedHob.scheduleDays.includes(i)?"#fff":"#ccc"}}>
                  {DAYS_FULL[i]}
                </div>
              ))}
            </div>
          </div>
          {/* Biểu đồ lịch sử */}
          <div style={{...s.statCard,borderColor:selectedHob.color+"44",flex:2}}>
            <div style={{fontSize:11,color:"#bbb",textTransform:"uppercase",letterSpacing:2,marginBottom:12}}>Lịch sử 12 tuần</div>
            <div style={{display:"flex",alignItems:"flex-end",gap:4,height:48}}>
              {history.map((w,i)=>(
                <div key={i} style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center"}}>
                  <div style={{width:"100%",borderRadius:3,
                    height:w.total?Math.max(4,Math.round(w.pct*44)):4,
                    background:w.total?(w.pct===1?selectedHob.color:w.pct>=0.5?selectedHob.color+"99":selectedHob.color+"44"):"#f0f0f0",
                    transition:"height .3s"}}/>
                </div>
              ))}
            </div>
            <div style={{display:"flex",justifyContent:"space-between",marginTop:4,fontSize:10,color:"#ccc"}}>
              <span>12 tuần trước</span><span>Tuần này</span>
            </div>
          </div>
        </div>

        {/* Calendar */}
        <div style={s.calWrap}>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:16}}>
            <button style={s.calNavBtn} onClick={()=>setCalViewMonth(({y,m})=>m===0?{y:y-1,m:11}:{y,m:m-1})}>←</button>
            <span style={{fontWeight:600,fontSize:15,color:"#111"}}>{MONTHS_VI[m]} {y}</span>
            <button style={s.calNavBtn} onClick={()=>setCalViewMonth(({y,m})=>m===11?{y:y+1,m:0}:{y,m:m+1})}>→</button>
          </div>
          <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",marginBottom:6}}>
            {DAYS_VI.map(d=><div key={d} style={{textAlign:"center",fontSize:11,color:"#bbb",fontWeight:600,padding:"4px 0"}}>{d}</div>)}
          </div>
          <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:4}}>
            {calDays.map((day,i)=>{
              if(!day) return <div key={i}/>;
              const dateStr=`${y}-${String(m+1).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
              const isScheduled=selectedHob.scheduleDays.includes(new Date(dateStr).getDay());
              const ci=selectedHob.checkins[dateStr];
              const isDone=ci?.done, isToday=dateStr===todayStr, isFuture=dateStr>todayStr;
              return (
                <div key={i} onClick={()=>{ if(!isFuture) openCheckin(dateStr); }}
                  title={ci?.note||""}
                  style={{
                    aspectRatio:"1",borderRadius:8,cursor:isFuture?"default":"pointer",position:"relative",
                    background:isDone?selectedHob.color:isScheduled&&!isFuture?selectedHob.color+"18":"#fafafa",
                    border:isToday?`2px solid ${selectedHob.color}`:isDone?"none":isScheduled?`1px dashed ${selectedHob.color}66`:"1px solid #f0f0f0",
                    opacity:isFuture?0.35:1, transition:"background .15s",
                  }}>
                  <div style={{width:"100%",height:"100%",display:"flex",flexDirection:"column",padding:"5px 5px 4px",boxSizing:"border-box",justifyContent:"space-between"}}>
                    <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
                      <span style={{fontSize:12,fontWeight:isToday?700:500,color:isDone?"#fff":isToday?selectedHob.color:"#555",lineHeight:1}}>{day}</span>
                      {isDone&&<span style={{fontSize:9,color:"#fff",fontWeight:700,lineHeight:1}}>✓</span>}
                    </div>
                    {ci?.note&&(
                      <span style={{fontSize:9,lineHeight:1.2,color:isDone?"rgba(255,255,255,0.85)":selectedHob.color,overflow:"hidden",display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical",wordBreak:"break-word",marginTop:2}}>
                        {ci.note.length>18?ci.note.slice(0,16)+"…":ci.note}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{display:"flex",gap:16,marginTop:14,fontSize:11,color:"#aaa",flexWrap:"wrap"}}>
            <span><span style={{display:"inline-block",width:10,height:10,borderRadius:2,background:selectedHob.color,marginRight:4,verticalAlign:"middle"}}/>Đã làm</span>
            <span><span style={{display:"inline-block",width:10,height:10,borderRadius:2,background:selectedHob.color+"18",border:`1px dashed ${selectedHob.color}66`,marginRight:4,verticalAlign:"middle"}}/>Có lịch</span>
            <span><span style={{display:"inline-block",width:10,height:10,borderRadius:2,background:"transparent",border:"1px solid #ddd",marginRight:4,verticalAlign:"middle"}}/>Không có lịch</span>
          </div>
        </div>
      </div>
    );
  }

  // ── ROOT RENDER ──────────────────────────────────────────────────
  const isProject = view==="project" && selectedProj;
  const isHobby   = view==="hobby"   && selectedHob;

  if(loading) return (
    <div style={{minHeight:"100vh",display:"flex",alignItems:"center",justifyContent:"center",background:"#f5f5f0",fontFamily:"'DM Mono','Fira Code','Courier New',monospace",color:"#bbb",fontSize:14}}>
      Đang tải...
    </div>
  );

  return (
    <div style={s.root}>
      <div style={s.bgGrid}/>
      <header style={s.header}>
        <div style={s.headerLeft}>
          {view!=="dashboard"&&(
            <button style={s.backBtn} onClick={()=>{setView("dashboard");setSelectedProjId(null);setSelectedHobId(null);setSortCol(null);}}>← Quay lại</button>
          )}
          <div>
            <div style={s.headerLabel}>{isProject?"Dự án":isHobby?"Hobby Tracker":"Tổng quan"}</div>
            <h1 style={s.headerTitle}>
              {isProject?<span><span style={{color:selectedProj.color,marginRight:8}}>{selectedProj.icon}</span>{selectedProj.name}</span>
                :isHobby?<span><span style={{color:selectedHob.color,marginRight:8}}>{selectedHob.icon}</span>{selectedHob.name}</span>
                :"SCHEDULE HUB"}
            </h1>
          </div>
        </div>
        <div style={{display:"flex",gap:10}}>
          {isProject&&<button style={{...s.addBtn,background:selectedProj.color}} onClick={openAddTask}>+ Thêm task</button>}
          {isHobby&&<button style={{...s.addBtn,background:"#fff",color:selectedHob.color,border:`1px solid ${selectedHob.color}55`}} onClick={openEditHobby}>✎ Chỉnh sửa</button>}
        </div>
      </header>

      <main style={s.main}>
        {view==="dashboard"&&<Dashboard/>}
        {view==="project"  &&<ProjectDetail/>}
        {view==="hobby"    &&<HobbyDetail/>}
      </main>

      {/* ── MODAL: Add Project ── */}
      {modal==="addProject"&&(
        <Modal title="Thêm dự án mới" onClose={()=>setModal(null)}>
          <label style={s.label}>Tên dự án</label>
          <input style={s.input} placeholder="VD: Ra mắt sản phẩm..." autoFocus
            value={projForm.name} onChange={e=>setProjForm({...projForm,name:e.target.value})}
            onKeyDown={e=>e.key==="Enter"&&addProject()}/>
          <ColorIconPicker color={projForm.color} setColor={c=>setProjForm({...projForm,color:c})} icon={projForm.icon} setIcon={ic=>setProjForm({...projForm,icon:ic})}/>
          <div style={{display:"flex",gap:10}}>
            <button style={{...s.addBtn,flex:1,background:projForm.color}} onClick={addProject}>Tạo dự án</button>
            <button style={{...s.addBtn,flex:1,...s.cancelBtn}} onClick={()=>setModal(null)}>Huỷ</button>
          </div>
        </Modal>
      )}

      {/* ── MODAL: Add Hobby ── */}
      {modal==="addHobby"&&(
        <Modal title="Thêm hobby mới" onClose={()=>setModal(null)}>
          <label style={s.label}>Tên hobby</label>
          <input style={s.input} placeholder="VD: Chạy bộ, Đọc sách..." autoFocus
            value={hobForm.name} onChange={e=>setHobForm({...hobForm,name:e.target.value})}/>
          <label style={s.label}>Các ngày trong tuần</label>
          <div style={{display:"flex",gap:8,marginBottom:16,flexWrap:"wrap"}}>
            {DAYS_VI.map((d,i)=>(
              <div key={i} onClick={()=>toggleScheduleDay(i)}
                style={{width:38,height:38,display:"flex",alignItems:"center",justifyContent:"center",borderRadius:8,cursor:"pointer",fontSize:13,fontWeight:600,
                  background:hobForm.scheduleDays.includes(i)?hobForm.color:"#f5f5f5",
                  color:hobForm.scheduleDays.includes(i)?"#fff":"#aaa",
                  border:hobForm.scheduleDays.includes(i)?`1px solid ${hobForm.color}`:"1px solid #eee"}}>
                {d}
              </div>
            ))}
          </div>
          {hobForm.scheduleDays.length===0&&<div style={{fontSize:12,color:"#FF7A5C",marginBottom:12}}>Chọn ít nhất 1 ngày</div>}
          <ColorIconPicker color={hobForm.color} setColor={c=>setHobForm({...hobForm,color:c})} icon={hobForm.icon} setIcon={ic=>setHobForm({...hobForm,icon:ic})}/>
          <div style={{display:"flex",gap:10}}>
            <button style={{...s.addBtn,flex:1,background:hobForm.color}} onClick={addHobby}>Tạo hobby</button>
            <button style={{...s.addBtn,flex:1,...s.cancelBtn}} onClick={()=>setModal(null)}>Huỷ</button>
          </div>
        </Modal>
      )}

      {/* ── MODAL: Edit Hobby ── */}
      {modal==="editHobby"&&selectedHob&&(
        <Modal title="Chỉnh sửa hobby" onClose={()=>setModal(null)}>
          <label style={s.label}>Tên hobby</label>
          <input style={s.input} autoFocus value={editHobForm.name} onChange={e=>setEditHobForm({...editHobForm,name:e.target.value})}/>
          <label style={s.label}>Lịch cố định</label>
          <div style={{display:"flex",gap:8,marginBottom:16,flexWrap:"wrap"}}>
            {DAYS_VI.map((d,i)=>(
              <div key={i} onClick={()=>toggleEditScheduleDay(i)}
                style={{width:38,height:38,display:"flex",alignItems:"center",justifyContent:"center",borderRadius:8,cursor:"pointer",fontSize:13,fontWeight:600,
                  background:editHobForm.scheduleDays.includes(i)?editHobForm.color:"#f5f5f5",
                  color:editHobForm.scheduleDays.includes(i)?"#fff":"#aaa",
                  border:editHobForm.scheduleDays.includes(i)?`1px solid ${editHobForm.color}`:"1px solid #eee"}}>
                {d}
              </div>
            ))}
          </div>
          {editHobForm.scheduleDays.length===0&&<div style={{fontSize:12,color:"#FF7A5C",marginBottom:12}}>Chọn ít nhất 1 ngày</div>}
          <ColorIconPicker color={editHobForm.color} setColor={c=>setEditHobForm({...editHobForm,color:c})} icon={editHobForm.icon} setIcon={ic=>setEditHobForm({...editHobForm,icon:ic})}/>
          <div style={{display:"flex",gap:10}}>
            <button style={{...s.addBtn,flex:1,background:editHobForm.color}} onClick={saveEditHobby}>Lưu thay đổi</button>
            <button style={{...s.addBtn,flex:1,...s.cancelBtn}} onClick={()=>setModal(null)}>Huỷ</button>
          </div>
        </Modal>
      )}

      {/* ── MODAL: Add/Edit Task ── */}
      {(modal==="addTask"||modal==="editTask")&&(
        <Modal title={modal==="editTask"?"Sửa task":"Thêm task mới"} onClose={()=>setModal(null)}>
          <label style={s.label}>Tên task</label>
          <input style={s.input} placeholder="Nhập tên công việc..." autoFocus
            value={taskForm.title} onChange={e=>setTaskForm({...taskForm,title:e.target.value})}/>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
            <div>
              <label style={s.label}>Trạng thái</label>
              <select style={s.select} value={taskForm.status} onChange={e=>setTaskForm({...taskForm,status:e.target.value})}>
                <option value="todo">Chờ làm</option><option value="doing">Đang làm</option><option value="done">Hoàn thành</option>
              </select>
            </div>
            <div>
              <label style={s.label}>Ưu tiên</label>
              <select style={s.select} value={taskForm.priority} onChange={e=>setTaskForm({...taskForm,priority:e.target.value})}>
                <option value="high">Cao</option><option value="medium">Vừa</option><option value="low">Thấp</option>
              </select>
            </div>
          </div>
          <label style={s.label}>Deadline</label>
          <input type="date" style={s.input} value={taskForm.due} onChange={e=>setTaskForm({...taskForm,due:e.target.value})}/>
          <div style={{display:"flex",gap:10,marginTop:8}}>
            <button style={{...s.addBtn,flex:1,background:selectedProj?.color||"#1a1a1a"}} onClick={saveTask}>
              {modal==="editTask"?"Lưu thay đổi":"Thêm task"}
            </button>
            <button style={{...s.addBtn,flex:1,...s.cancelBtn}} onClick={()=>setModal(null)}>Huỷ</button>
          </div>
        </Modal>
      )}

      {/* ── MODAL: Check-in ── */}
      {modal==="checkin"&&checkinDate&&(
        <Modal title={`Check-in — ${checkinDate}`} onClose={()=>setModal(null)}>
          <div style={{marginBottom:16,fontSize:14,color:"#555"}}>
            {DAYS_FULL[new Date(checkinDate).getDay()]}, {new Date(checkinDate).getDate()} {MONTHS_VI[new Date(checkinDate).getMonth()]}
          </div>
          <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:20}}>
            <button onClick={toggleCheckinDone}
              style={{padding:"10px 20px",borderRadius:8,border:"none",cursor:"pointer",fontWeight:700,fontSize:14,fontFamily:"inherit",
                background:selectedHob?.checkins[checkinDate]?.done?selectedHob.color:"#f0f0f0",
                color:selectedHob?.checkins[checkinDate]?.done?"#fff":"#aaa"}}>
              {selectedHob?.checkins[checkinDate]?.done?"✓ Đã hoàn thành":"Đánh dấu hoàn thành"}
            </button>
          </div>
          <label style={s.label}>Ghi chú</label>
          <input style={s.input} placeholder="VD: Chạy 5km, đọc 20 trang..." value={checkinNote}
            onChange={e=>setCheckinNote(e.target.value)}
            onKeyDown={e=>e.key==="Enter"&&saveCheckinNote()}/>
          <div style={{display:"flex",gap:10}}>
            <button style={{...s.addBtn,flex:1,background:selectedHob?.color}} onClick={saveCheckinNote}>Lưu</button>
            <button style={{...s.addBtn,flex:1,...s.cancelBtn}} onClick={()=>setModal(null)}>Đóng</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const s = {
  root:       { minHeight:"100vh", background:"#f5f5f0", color:"#1a1a1a", fontFamily:"'DM Mono','Fira Code','Courier New',monospace", position:"relative" },
  bgGrid:     { position:"fixed", inset:0, pointerEvents:"none", zIndex:0, backgroundImage:"linear-gradient(#00000007 1px,transparent 1px),linear-gradient(90deg,#00000007 1px,transparent 1px)", backgroundSize:"40px 40px" },
  header:     { position:"relative", zIndex:10, display:"flex", alignItems:"flex-end", justifyContent:"space-between", padding:"28px 40px 18px", borderBottom:"1px solid #e8e8e0", background:"#fff" },
  headerLeft: { display:"flex", alignItems:"flex-end", gap:20 },
  headerLabel:{ fontSize:10, color:"#bbb", textTransform:"uppercase", letterSpacing:3, marginBottom:3 },
  headerTitle:{ fontSize:24, fontWeight:700, margin:0, letterSpacing:-0.5, color:"#111" },
  backBtn:    { background:"transparent", border:"1px solid #ddd", color:"#666", padding:"7px 14px", borderRadius:6, cursor:"pointer", fontSize:12, marginBottom:3, fontFamily:"inherit" },
  addBtn:     { background:"#1a1a1a", color:"#fff", border:"none", padding:"10px 20px", borderRadius:6, cursor:"pointer", fontWeight:700, fontSize:13, fontFamily:"inherit" },
  addBtnSmall:{ background:"transparent", border:"1px dashed #ccc", color:"#aaa", padding:"8px 16px", borderRadius:6, cursor:"pointer", fontSize:12, fontFamily:"inherit" },
  cancelBtn:  { background:"#f5f5f0", color:"#888", border:"1px solid #e0e0d8" },
  main:       { position:"relative", zIndex:5, padding:"24px 40px" },
  list:       { display:"flex", flexDirection:"column", gap:5 },
  listHeader: { display:"flex", alignItems:"center", padding:"0 14px 7px", fontSize:10, color:"#bbb", textTransform:"uppercase", letterSpacing:2 },
  colStat:    { flex:"0 0 68px", textAlign:"center" },
  row:        { display:"flex", alignItems:"center", background:"#fff", borderRadius:9, padding:"12px 14px", cursor:"pointer", userSelect:"none" },
  dragHandle: { flex:"0 0 22px", fontSize:17, color:"#ccc", cursor:"grab", display:"flex", alignItems:"center", justifyContent:"center", marginRight:10, flexShrink:0 },
  deleteBtn:  { background:"transparent", border:"none", color:"#ddd", cursor:"pointer", fontSize:13, padding:"2px 6px", fontFamily:"inherit" },
  emptyMsg:   { textAlign:"center", padding:"24px 0", color:"#ccc", fontSize:13 },
  tableWrap:  { background:"#fff", border:"1px solid #e8e8e0", borderRadius:12, overflow:"hidden", boxShadow:"0 1px 3px rgba(0,0,0,0.05)" },
  table:      { width:"100%", borderCollapse:"collapse" },
  th:         { textAlign:"left", padding:"12px 16px", fontSize:11, color:"#aaa", textTransform:"uppercase", letterSpacing:2, borderBottom:"1px solid #eee", fontWeight:500, background:"#fafaf8" },
  tr:         { borderBottom:"1px solid #f5f5f0" },
  td:         { padding:"12px 16px", fontSize:14, verticalAlign:"middle" },
  iconBtn:    { background:"transparent", border:"none", color:"#ccc", cursor:"pointer", fontSize:14, padding:"2px 6px", fontFamily:"inherit" },
  statCard:   { background:"#fff", border:"1px solid", borderRadius:10, padding:"16px 20px", minWidth:120 },
  calWrap:    { background:"#fff", border:"1px solid #e8e8e0", borderRadius:12, padding:"20px", boxShadow:"0 1px 3px rgba(0,0,0,0.05)" },
  calNavBtn:  { background:"transparent", border:"1px solid #eee", color:"#666", width:32, height:32, borderRadius:6, cursor:"pointer", fontSize:15, fontFamily:"inherit" },
  overlay:    { position:"fixed", inset:0, background:"rgba(0,0,0,0.25)", backdropFilter:"blur(4px)", display:"flex", alignItems:"center", justifyContent:"center", zIndex:100 },
  modal:      { background:"#fff", border:"1px solid #e8e8e0", borderRadius:14, padding:28, width:"100%", maxWidth:460, boxShadow:"0 8px 32px rgba(0,0,0,0.10)", maxHeight:"90vh", overflowY:"auto" },
  modalTitle: { fontSize:18, fontWeight:700, margin:"0 0 20px", color:"#111" },
  label:      { display:"block", fontSize:10, color:"#bbb", textTransform:"uppercase", letterSpacing:2, marginBottom:7 },
  input:      { width:"100%", background:"#fafaf8", border:"1px solid #e8e8e0", color:"#1a1a1a", padding:"10px 14px", borderRadius:8, fontSize:14, fontFamily:"inherit", marginBottom:16, boxSizing:"border-box", outline:"none" },
  select:     { width:"100%", background:"#fafaf8", border:"1px solid #e8e8e0", color:"#1a1a1a", padding:"10px 14px", borderRadius:8, fontSize:14, fontFamily:"inherit", marginBottom:16, boxSizing:"border-box", outline:"none", appearance:"none" },
};
