<script setup>
defineProps({ title: { type: String, required: true }, done: Boolean })
defineEmits(['toggle'])
</script>

<template>
  <li :class="{ done }" @click="$emit('toggle')">{{ title }}</li>
</template>

<style scoped>
.done {
  text-decoration: line-through;
}
</style>
