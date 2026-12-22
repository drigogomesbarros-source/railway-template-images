import { PurchaseIcon } from "../../lib/doravelli-brand"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Business } from "../../lib/doravelli-business"
export const config=defineRouteConfig({label:"Compras",icon:PurchaseIcon})
export default function Page(){return <Business mode="purchases"/>}
