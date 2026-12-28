export type Account = { id: string; email: string }
export type Coordinates = { lat: number; lng: number }
export type Pin = Coordinates & {
  id: string
  address: string | null
  createdAt: string
  updatedAt: string
}
