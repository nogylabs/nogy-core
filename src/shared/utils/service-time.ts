export type Calendar={zone:string;days:number[];start:string;end:string;holidays:{start:string;end:string;annual:boolean}[]};
export type ClockSnapshot={minutes:number;calendar:Calendar|null;fieldName:string;revision:number};
export const day=86400000;
const minute=60000;
export const toMinute=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3,5));
export const iso=(d:Date)=>d.toISOString().slice(0,10);
export const formatter=(zone:string)=>new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function zoneParts(f:Intl.DateTimeFormat,utc:number){
  const p=Object.fromEntries(f.formatToParts(new Date(utc)).map(x=>[x.type,x.value]));
  return Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute);
}
function workingDate(cal:Calendar,stamp:number){
  const date=new Date(stamp),key=iso(date);
  return cal.days.includes(date.getUTCDay()) && !cal.holidays.some(h=>{
    const [a,b,v]=h.annual?[h.start.slice(5),h.end.slice(5),key.slice(5)]:[h.start,h.end,key];
    return a<=b?v>=a&&v<=b:v>=a||v<=b;
  });
}
// Partition a UTC day at offset transitions. The overlap calculation then treats both
// occurrences of an autumn hour independently and skips nonexistent spring minutes.
export function intervals(startUtc:number,cal:Calendar,f:Intl.DateTimeFormat){
  const from=Math.floor(startUtc/day)*day,end=from+day,spans:[number,number][]=[];
  const offset=(t:number)=>zoneParts(f,t)-t;
  let lo=from;
  while(lo<end){
    const off=offset(lo);let hi=end;
    if(off!==offset(end-minute)){
      let a=lo/minute,b=(end-minute)/minute;
      while(b-a>1){const mid=Math.floor((a+b)/2);if(offset(mid*minute)===off)a=mid;else b=mid;}
      hi=b*minute;
    }
    const localLo=lo+off,localEnd=hi+off;
    for(let date=Math.floor(localLo/day)*day;date<localEnd;date+=day){
      if(!workingDate(cal,date))continue;
      const a=Math.max(lo,date+toMinute(cal.start)*minute-off),b=Math.min(hi,date+toMinute(cal.end)*minute-off);
      if(b>a)spans.push([a,b]);
    }
    lo=hi;
  }
  return spans;
}
export function elapsedSeconds(start:Date,end:Date,cal:Calendar|null){
  if(!cal)return Math.max(0,(+end-+start)/1000);
  const f=formatter(cal.zone);let total=0;
  for(let d=Math.floor(+start/day)*day;d<+end;d+=day)for(const [a,b] of intervals(d,cal,f))total+=Math.max(0,Math.min(b,+end)-Math.max(a,+start));
  return total/1000;
}

type Cycle = {
  state: string; startedAt: Date; endedAt: Date | null; runningFrom: Date | null;
  dueAt: Date | null; breachedAt: Date | null; remainingSeconds: number; snapshot: unknown;
};

// Request-local cache. The UI only needs open intervals, never the full holiday list.
export function clockProjection(now = new Date()) {
  const schedules = new Map<string, [number, number][]>();
  return (cycle: Cycle) => {
    const snap = cycle.snapshot as ClockSnapshot & { ruleName?: string };
    const cal = snap.calendar;
    const running = cycle.runningFrom && !cycle.endedAt && cycle.state === 'RUNNING';
    const spent = running ? elapsedSeconds(cycle.runningFrom!, now, cal) : 0;
    const remainingSeconds = cycle.remainingSeconds - Math.floor(spent);
    let windows: [number, number][] | null = null;
    if (running && cal) {
      const key = JSON.stringify(cal);
      windows = schedules.get(key) ?? [];
      if (!schedules.has(key)) {
        const fmt = formatter(cal.zone);
        for (let i = 0; i < 8; i++) windows.push(...intervals(+now + i * day, cal, fmt));
        schedules.set(key, windows);
      }
    }
    return {
      state: cycle.state, dueAt: cycle.dueAt, endedAt: cycle.endedAt, startedAt: cycle.startedAt,
      breachedAt: cycle.breachedAt, remainingSeconds, serverTime: +now, windows,
      targetSeconds: snap.minutes * 60, ruleName: snap.ruleName ?? null,
      calendar: cal?.zone ?? null,
    };
  };
}
