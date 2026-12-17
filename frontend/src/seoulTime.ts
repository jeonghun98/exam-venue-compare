const date = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul', year:'numeric', month:'2-digit', day:'2-digit'})
const time = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Seoul', hour:'2-digit', minute:'2-digit', hourCycle:'h23'})

export function seoulDate(instant:number) {
  return date.format(instant)
}

export function seoulTime(instant:number) {
  return time.format(instant)
}
