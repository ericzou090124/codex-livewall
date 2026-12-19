import test from 'node:test';
import assert from 'node:assert/strict';
import { createSceneTextRuntime } from '../src/scene-text.mjs';

const text = createSceneTextRuntime();
const clockScript = "export function update(value){ let time = new Date(); let hours=time.getHours(); if(!scriptProperties.use24hFormat) hours%=12; hours=('00'+hours).slice(-2); let minutes=('00'+time.getMinutes()).slice(-2); value='-'+hours+scriptProperties.delimiter+minutes+'-'; if(scriptProperties.showSeconds){ let seconds=('00'+time.getSeconds()).slice(-2); value+=scriptProperties.delimiter+seconds; } return value; }";
const spacedCalendar = "/* monthFormat dayFormat useDelimiter addDelimiter */ export function update(value){let date=new Date(); let day=['S U N','M O N']; let months=['JAN','FEB']; if(scriptProperties.showDay==true){return day[date.getDay()]} if(scriptProperties.showDay==false){return date.getDate()+delimiterValue+months[date.getMonth()]+delimiterValue+date.getFullYear();} }";
const abbreviatedCalendar = "/* monthFormat dayFormat useDelimiter addDelimiter */ export function update(value){let date=new Date(); let day=['Sun','Mon']; let months=[' January ']; if(scriptProperties.showDay==true){return day[date.getDay()]} if(scriptProperties.showDay==false){return date.getDate()+delimiterValue+months[date.getMonth()]+delimiterValue+date.getFullYear();} }";

test('restricted SceneScript recognises stock clock and calendar profiles only', () => {
  assert.equal(text.analyze(clockScript), 'clock');
  assert.equal(text.analyze(spacedCalendar), 'calendar-spaced');
  assert.equal(text.analyze(abbreviatedCalendar), 'calendar-abbreviated');
  assert.equal(text.analyze("export function update(){ engine.registerAudioBuffers(64); return 'x' }"), null);
  assert.equal(text.analyze("export function update(){ new Date(); eval('getHours() getMinutes() getSeconds() use24hFormat showSeconds delimiter slice(-2) return value') }"), null);
});

test('clock profile follows local hours, 24h/12h format, delimiter and seconds', () => {
  const date = new Date(2026, 11, 19, 0, 5, 7);
  assert.equal(text.evaluate({ script: clockScript, scriptproperties: { use24hFormat: false, showSeconds: false, delimiter: ':' } }, date), '-12:05-');
  assert.equal(text.evaluate({ script: clockScript, scriptproperties: { use24hFormat: true, showSeconds: true, delimiter: '.' } }, date), '-00.05-.07');
  date.setHours(15, 42, 9);
  assert.equal(text.evaluate({ script: clockScript, scriptproperties: { use24hFormat: false, showSeconds: true, delimiter: ':' } }, date), '-03:42-:09');
});

test('calendar profiles update day, numeric and named months and full year from Date', () => {
  const date = new Date(2026, 0, 4, 12, 0, 0);
  const props = { showDay: true, dayFormat: '1', monthFormat: '1', useDelimiter: true, addDelimiter: '/' };
  assert.equal(text.evaluate({ script: spacedCalendar, scriptproperties: props }, date), 'S U N');
  props.showDay = false;
  assert.equal(text.evaluate({ script: spacedCalendar, scriptproperties: props }, date), '4/1/2026');
  props.monthFormat = '2';
  assert.equal(text.evaluate({ script: spacedCalendar, scriptproperties: props }, date), '4/JAN/2026');
  props.useDelimiter = false;
  assert.equal(text.evaluate({ script: spacedCalendar, scriptproperties: props }, date), '4 JAN 2026');
  assert.equal(text.evaluate({ script: abbreviatedCalendar, scriptproperties: { ...props, monthFormat: 3 } }, date), '4 January 2026');
});

