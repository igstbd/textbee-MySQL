// ecoTEXT mark: an emerald rounded tile with a white message bubble and a lime
// leaf. Inline so it follows the brand palette without shipping an orange PNG.
export default function BrandMark({
  className,
}: {
  className?: string
}) {
  return (
    <svg
      viewBox='0 0 32 32'
      className={className}
      role='img'
      aria-label='ecoTEXT'
    >
      <rect width='32' height='32' rx='9' fill='#10b981' />
      <path
        d='M9 10.5h14a3 3 0 0 1 3 3v6.8a3 3 0 0 1-3 3h-6.7l-3.8 2.9v-2.9H9a3 3 0 0 1-3-3v-6.8a3 3 0 0 1 3-3Z'
        fill='#fff'
      />
      <circle cx='12' cy='16.9' r='1.35' fill='#10b981' />
      <circle cx='16' cy='16.9' r='1.35' fill='#14b8a6' />
      <circle cx='20' cy='16.9' r='1.35' fill='#84cc16' />
      <path
        d='M22.8 6.4c2.4-.5 4.4.6 4.8 2.9-2.4.6-4.4-.5-4.8-2.9Z'
        fill='#84cc16'
      />
    </svg>
  )
}
