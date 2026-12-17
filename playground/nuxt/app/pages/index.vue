<script setup lang="ts">
const todos = useState('todos', () => [
  { id: 1, title: 'Write fixtures', done: true },
  { id: 2, title: 'Verify signatures', done: false },
])
const remaining = computed(() => todos.value.filter((todo) => !todo.done).length)
useHead({ title: 'Todos' })
</script>

<template>
  <main>
    <h1>Todos</h1>
    <p v-if="remaining > 0">{{ remaining }} remaining</p>
    <ul>
      <TodoItem
        v-for="todo in todos"
        :key="todo.id"
        :title="todo.title"
        :done="todo.done"
        @toggle="todo.done = !todo.done"
      />
    </ul>
    <NuxtLink to="/about">About</NuxtLink>
  </main>
</template>

<style scoped>
main {
  font-family: sans-serif;
}
</style>
