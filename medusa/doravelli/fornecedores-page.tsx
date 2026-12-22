import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Business } from "../../lib/doravelli-business"
export const config=defineRouteConfig({label:"Fornecedores"})
export default function Page(){return <Business mode="suppliers"/>}
