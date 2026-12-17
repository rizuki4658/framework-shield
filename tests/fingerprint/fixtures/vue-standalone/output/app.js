/* global Vue */
const { createApp, ref, computed } = Vue

const TodoItem = {
  props: { title: { type: String, required: true }, done: Boolean },
  emits: ['toggle'],
  template: `<li :class="{ done }" @click="$emit('toggle')">{{ title }}</li>`,
}

createApp({
  components: { TodoItem },
  setup() {
    const todos = ref([
      { id: 1, title: 'Write fixtures', done: true },
      { id: 2, title: 'Verify signatures', done: false },
    ])
    const remaining = computed(() => todos.value.filter((todo) => !todo.done).length)
    const toggle = (todo) => {
      todo.done = !todo.done
    }
    return { todos, remaining, toggle }
  },
  template: `
    <main>
      <h1>Todos</h1>
      <p v-if="remaining > 0">{{ remaining }} remaining</p>
      <ul>
        <TodoItem v-for="todo in todos" :key="todo.id" v-bind="todo" @toggle="toggle(todo)" />
      </ul>
    </main>
  `,
}).mount('#app')
