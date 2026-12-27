<script setup>
import { ref, watch } from 'vue'
import { useKkwari } from '../adapters/vue.mjs'
import { ink, money, message, step, choices, totalClass } from './format.mjs'

const props = defineProps({ store: Object, controls: Object, fields: Object })
const view = useKkwari(props.store)
// DOM editing is local. Preserve the exact form text across Vue renders.
const draft = ref(null)
function edit(event) {
  const form = new FormData(event.currentTarget)
  draft.value = { copies: form.get('copies'), inks: form.get('inks') }
}
watch(view, () => {
  draft.value = null
})
</script>

<template>
  <div class="ledger" :data-revision="view.stamp.revision">
    <h1>인쇄 조건</h1>
    <form
      :key="view.stamp.revision"
      @input="edit"
      @submit.prevent="controls.submit($event.currentTarget, view)"
    >
      <fieldset :disabled="!view.actions.includes('press.estimate')">
        <legend>인쇄 부수</legend>
        <div class="seg copies">
          <button type="button" aria-label="한 부 줄이기" @click="step($event.currentTarget, false)">
            −
          </button>
          <label>
            <input
              type="number"
              aria-label="인쇄 부수"
              name="copies"
              :min="fields.copies.minimum"
              :max="fields.copies.maximum"
              required
              :value="draft?.copies ?? view.printRun.copies"
            />
            부
          </label>
          <button type="button" aria-label="한 부 늘리기" @click="step($event.currentTarget, true)">
            ＋
          </button>
        </div>
      </fieldset>
      <fieldset :disabled="!view.actions.includes('press.estimate')">
        <legend>잉크 색상 수</legend>
        <div class="seg inks">
          <label v-for="n in choices(fields.inks)" :key="n">
            <input
              type="radio"
              name="inks"
              :value="n"
              :checked="draft ? draft.inks === String(n) : view.printRun.inks === n"
            />
            <span>{{ n }}도</span>
          </label>
        </div>
      </fieldset>
      <button class="primary" :disabled="!view.actions.includes('press.estimate')">견적 계산</button>
    </form>
    <section aria-live="polite" aria-label="견적 결과">
      <table v-if="view.estimate" aria-label="견적 명세">
        <thead>
          <tr>
            <th>용지</th>
            <th>인쇄 횟수</th>
            <th>잉크</th>
            <th>인쇄비</th>
            <th>잉크비</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td data-label="용지">{{ view.estimate.sheets }}장</td>
            <td data-label="인쇄 횟수">{{ view.estimate.impressions }}회</td>
            <td data-label="잉크">{{ ink(view.estimate) }}</td>
            <td data-label="인쇄비">{{ money(view.estimate.printKrw) }}</td>
            <td data-label="잉크비">{{ money(view.estimate.inkKrw) }}</td>
          </tr>
        </tbody>
      </table>
      <div class="sum">
        <div v-if="view.estimate">
          <h2>예상 합계</h2>
          <strong :class="totalClass(view.estimate.totalKrw)">{{ money(view.estimate.totalKrw) }}</strong>
        </div>
        <button
          v-if="view.actions.includes('press.save')"
          class="secondary"
          :disabled="draft !== null"
          @click="controls.invoke('press.save', view)"
        >
          견적 보관
        </button>
        <button
          v-if="view.actions.includes('press.status')"
          class="secondary"
          @click="controls.invoke('press.status', view)"
        >
          보관 결과 확인
        </button>
      </div>
      <p class="message" v-if="message(view)">{{ message(view) }}</p>
      <p class="message" v-if="draft && view.estimate">바뀐 조건으로 견적을 다시 계산해 주세요.</p>
    </section>
  </div>
</template>
