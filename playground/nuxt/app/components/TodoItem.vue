<script setup lang="ts">
defineProps<{ title: string; done: boolean }>()
defineEmits<{ toggle: [] }>()
</script>

<template>
  <li :class="{ done }" @click="$emit('toggle')">{{ title }}</li>
</template>

<style scoped>
.done {
  text-decoration: line-through;
}
</style>
