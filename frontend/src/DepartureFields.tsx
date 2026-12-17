import { seoulDate } from './seoulTime'

export type Departure = { enabled:boolean; date:string; time:string }

export function DepartureFields({value, onChange}: {value:Departure; onChange:(value:Departure) => void}) {
  return <fieldset className="departure">
    <legend className="field-label">경로 검색 기준</legend>
    <div className="departure-options">
      {['기본 예상 경로', '출발시간 지정'].map((label,index) => {
        const enabled = index === 1
        return <button type="button" key={label} aria-pressed={value.enabled === enabled}
          onClick={() => {if (value.enabled !== enabled) onChange({...value, enabled})}}>{label}</button>
      })}
    </div>
    {value.enabled && <>
      <div className="departure-inputs">
        <label>시험일<input type="date" min={seoulDate(Date.now())} max="9999-12-31" required value={value.date}
          onChange={event => onChange({...value,date:event.target.value})}/></label>
        <label>출발시간<input type="time" required value={value.time}
          onChange={event => onChange({...value,time:event.target.value})}/></label>
      </div>
      <p>한국 시간(KST) 기준입니다. 선택한 날짜의 공식 시험 일정과 접수 가능 여부는 별도로 확인해 주세요.</p>
    </>}
  </fieldset>
}
